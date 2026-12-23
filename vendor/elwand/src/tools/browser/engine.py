"""CDP-driven Chromium used by the agent's ``browser`` tool.

Design mirrors the Artex/Playwright-MCP loop with Elwand's existing CDP stack:

* a persistent Chromium profile (logins/cookies survive between turns),
* ref-based accessibility snapshots (``e1``, ``e2`` …) plus a ``content`` mode
  for reading,
* real mouse/keyboard events via ``Input.dispatchMouseEvent`` /
  ``Input.insertText``,
* network traffic recorded into the inventory through the same
  ``surface.record_url`` used by webfetch/the webrecorder.

No Playwright/Node dependency: it reuses ``websocket-client`` (already a
dependency) and ``browser_finder``.
"""

import base64
import json
import os
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

from src.tools.webrecorder.browser_finder import find_browsers
from . import snapshot as snapshot_mod
from .collector import COLLECTOR_JS
from .profile_locks import clear_stale_profile_locks

DEBUG_PORT = 9334
_PROFILE_NAME = "browser_profile"
_NAV_TIMEOUT = 25.0
_DEFAULT_DEPTH = 6
_DEFAULT_NODES = 400
_MAX_CONTENT = 20000
_MAX_EVAL = 8000

_RECORD_TYPES = {"Document", "XHR", "Fetch", "EventSource", "WebSocket"}

_KEYS = {
    "Enter": 13, "Tab": 9, "Escape": 27, "Backspace": 8, "Delete": 46,
    "ArrowUp": 38, "ArrowDown": 40, "ArrowLeft": 37, "ArrowRight": 39,
    "Home": 36, "End": 35, "PageUp": 33, "PageDown": 34, "Space": 32,
}

_TARGET_JS = (r"""
(() => {
  __DEEP__
  const t = __TARGET__;
  let el = null;
  if (t.ref) {
    el = __ewDeep.queryFirst('[data-elwand-ref="' + t.ref + '"]');
  } else if (t.selector) {
    try { el = __ewDeep.queryFirst(t.selector); } catch (e) { el = null; }
  } else if (t.text) {
    const needle = t.text.toLowerCase();
    const interactiveRoles = new Set([
      "button", "link", "checkbox", "radio", "textbox", "searchbox",
      "combobox", "menuitem", "option", "tab", "switch", "spinbutton",
      "slider", "treeitem", "menuitemcheckbox", "menuitemradio",
    ]);
    const isInteractive = (e) => {
      try {
        const tag = e.tagName.toLowerCase();
        if (["a", "button", "input", "textarea", "select", "summary"].includes(tag))
          return true;
        const role = (e.getAttribute("role") || "").toLowerCase();
        if (interactiveRoles.has(role)) return true;
        if (e.hasAttribute("onclick") || e.hasAttribute("onkeydown") ||
            e.hasAttribute("tabindex")) return true;
      } catch (err) {}
      return false;
    };
    const exact = [];
    const partial = [];
    for (const e of __ewDeep.allElements()) {
      try {
        if (!isInteractive(e)) continue;
        if (!__ewDeep.isVisible(e)) continue;
        const label = ((e.innerText || e.value || e.getAttribute("aria-label") || "")
          .replace(/\s+/g, " ").trim().toLowerCase());
        if (!label) continue;
        if (label === needle) exact.push(e);
        else if (label.includes(needle)) partial.push(e);
      } catch (err) {}
    }
    el = exact[0] || partial[0] || null;
  }
  if (!el) return null;
  return __ewDeep.viewportPoint(el);
})()
""").replace("__DEEP__", snapshot_mod.DEEP_JS)

_FOCUS_JS = (r"""
(() => {
  __DEEP__
  const t = __TARGET__;
  let el = null;
  if (t.ref) {
    el = __ewDeep.queryFirst('[data-elwand-ref="' + t.ref + '"]');
  } else if (t.selector) {
    try { el = __ewDeep.queryFirst(t.selector); } catch (e) { el = null; }
  }
  if (!el) return false;
  try { el.scrollIntoView({block: "center"}); } catch (e) {}
  el.focus();
  try {
    if (el.select) {
      el.select();
    } else if (el.isContentEditable) {
      const doc = el.ownerDocument || document;
      const range = doc.createRange();
      range.selectNodeContents(el);
      const sel = doc.defaultView.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
  } catch (e) {}
  return true;
})()
""").replace("__DEEP__", snapshot_mod.DEEP_JS)

_SELECT_JS = (r"""
(() => {
  __DEEP__
  const t = __TARGET__;
  const value = __VALUE__;
  let el = null;
  if (t.ref) {
    el = __ewDeep.queryFirst('[data-elwand-ref="' + t.ref + '"]');
  } else if (t.selector) {
    try { el = __ewDeep.queryFirst(t.selector); } catch (e) { el = null; }
  }
  if (!el) return false;
  el.value = value;
  const doc = el.ownerDocument || document;
  const view = doc.defaultView || window;
  el.dispatchEvent(new view.Event("input", {bubbles: true}));
  el.dispatchEvent(new view.Event("change", {bubbles: true}));
  return true;
})()
""").replace("__DEEP__", snapshot_mod.DEEP_JS)


class _CDPSession:
    """Thread-safe CDP websocket: one reader thread, calls wait by id."""

    def __init__(self, ws_url, on_event=None):
        from websocket import create_connection

        self._ws = create_connection(ws_url, timeout=5)
        self._ws.settimeout(0.5)
        self._on_event = on_event
        self._send_lock = threading.Lock()
        self._waiters = {}
        self._id = 0
        self._running = True
        self._thread = threading.Thread(target=self._reader, daemon=True)
        self._thread.start()

    def _reader(self):
        from websocket import WebSocketTimeoutException

        while self._running:
            try:
                data = self._ws.recv()
            except WebSocketTimeoutException:
                continue
            except Exception:
                break
            if not data:
                continue
            try:
                msg = json.loads(data)
            except Exception:
                continue
            if "id" in msg:
                waiter = self._waiters.pop(msg["id"], None)
                if waiter:
                    box, event = waiter
                    box.update(msg)
                    event.set()
            elif self._on_event:
                try:
                    self._on_event(msg)
                except Exception:
                    pass

    def call(self, method, params=None, timeout=20):
        event = threading.Event()
        box = {}
        with self._send_lock:
            self._id += 1
            msg_id = self._id
            self._waiters[msg_id] = (box, event)
            payload = {"id": msg_id, "method": method}
            if params:
                payload["params"] = params
            self._ws.send(json.dumps(payload))
        if not event.wait(timeout):
            self._waiters.pop(msg_id, None)
            raise TimeoutError(f"CDP {method} timed out")
        if "error" in box:
            err = box["error"]
            raise RuntimeError(err.get("message", str(err)))
        return box.get("result") or {}

    @property
    def alive(self):
        return self._running and self._thread.is_alive()

    def close(self):
        self._running = False
        try:
            self._ws.close()
        except Exception:
            pass
        try:
            self._thread.join(timeout=1)
        except Exception:
            pass


class BrowserEngine:
    def __init__(self):
        self._lock = threading.RLock()
        self._proc = None
        self._session = None
        self._headless = None
        self._pages = []
        self._pid = None
        self._proxy_args = None
        self._capture_q = queue.Queue()
        self._capture_thread = None
        self._requests = {}
        self._writer = None
        self._writer_q = queue.Queue()
        self._writer_thread = None
        self._writer_lock = threading.Lock()
        self._shutdown = False
        self._preload_id = None
        self._target_id = None
        self._seen_page_ids = set()
        self._pending_dialog = None
        self._dialog_note = ""
        self._dialog_lock = threading.Lock()
        self._activity = None
        self._activity_listeners = []

    def _emit(self, action, detail="", url=None):
        callbacks = []
        callback = getattr(self, "_activity", None)
        if callback is not None:
            callbacks.append(callback)
        with self._lock:
            callbacks.extend(list(self._activity_listeners))
        for callback in callbacks:
            try:
                callback(action, detail, url)
            except Exception:
                pass

    def add_activity_listener(self, callback):
        if callback is None:
            return
        with self._lock:
            if callback not in self._activity_listeners:
                self._activity_listeners.append(callback)

    def remove_activity_listener(self, callback):
        with self._lock:
            try:
                self._activity_listeners.remove(callback)
            except ValueError:
                pass

    # ─── lifecycle ───────────────────────────────────────────

    @staticmethod
    def _headless_setting():
        try:
            from src import settings
            headless = bool(settings.get("browser_headless", False))
        except Exception:
            headless = False
        if (sys.platform.startswith("linux") and not headless
                and not os.environ.get("DISPLAY")
                and not os.environ.get("WAYLAND_DISPLAY")):
            return True
        return headless

    @staticmethod
    def _browser_path():
        found = find_browsers()
        if not found:
            raise RuntimeError(
                "No Chromium-based browser found (Chrome, Chromium, Brave "
                "or Edge). Install one to use the browser tool.")
        for path, label in found.items():
            if label == "Google Chrome":
                return path
        return next(iter(found))

    def _ensure_capture(self):
        if self._capture_thread and self._capture_thread.is_alive():
            return
        self._capture_thread = threading.Thread(
            target=self._capture_loop, daemon=True)
        self._capture_thread.start()

    def _capture_loop(self):
        from src.machines import surface
        while True:
            item = self._capture_q.get()
            if item is None:
                return
            url, status, method = item
            try:
                surface.record_url(url, status=status, method=method,
                                   source="browser")
            except Exception:
                pass

    def _on_event(self, msg):
        method = msg.get("method")
        params = msg.get("params") or {}
        if method == "Page.javascriptDialogOpening":
            dialog = {
                "type": params.get("type") or "dialog",
                "message": params.get("message") or "",
                "url": params.get("url") or "",
                "defaultPrompt": params.get("defaultPrompt") or "",
            }
            self._pending_dialog = dialog
            # A JS dialog blocks the renderer, so an in-flight CDP command
            # (e.g. the click that opened it) may never return until it is
            # dismissed. Handle it from a helper thread to avoid deadlocking
            # the CDP reader.
            threading.Thread(
                target=self._dismiss_dialog,
                args=(dialog,),
                daemon=True,
            ).start()
            return
        if method == "Page.javascriptDialogClosed":
            self._pending_dialog = None
            return
        if self._writer is None:
            url = ""
            if method == "Page.frameNavigated":
                url = (params.get("frame") or {}).get("url", "")
            elif method == "Network.requestWillBeSent":
                url = (params.get("request") or {}).get("url", "")
            if url.startswith(("http://", "https://")):
                self._start_writer(url)
        if self._writer is not None:
            try:
                self._writer_q.put(msg)
            except Exception:
                pass
        try:
            if method == "Network.requestWillBeSent":
                req = params.get("request") or {}
                self._requests[params.get("requestId")] = (
                    req.get("url", ""), req.get("method", "GET"),
                    params.get("type", ""))
            elif method == "Network.responseReceived":
                rid = params.get("requestId")
                info = self._requests.pop(rid, None)
                resp = params.get("response") or {}
                url = resp.get("url", "")
                if not info or not url.startswith(("http://", "https://")):
                    return
                _u, req_method, rtype = info
                if rtype and rtype not in _RECORD_TYPES:
                    return
                self._capture_q.put((url, resp.get("status"), req_method))
            elif method == "Network.webSocketCreated":
                url = params.get("url", "")
                if url.startswith(("http://", "https://", "ws://", "wss://")):
                    url = url.replace("ws://", "http://", 1).replace(
                        "wss://", "https://", 1)
                    self._capture_q.put((url, None, "GET"))
        except Exception:
            pass

    def _start_writer(self, url):
        """Start the navigation recording for this browser session."""
        with self._writer_lock:
            if self._writer is not None or self._shutdown:
                return
            self._start_writer_locked(url)

    def _start_writer_locked(self, url):
        # CDP navigation storage is intentionally disabled: all HTTP(S)
        # request/response evidence now lives in the internal proxy store.
        self._writer = None

    def _writer_loop(self, writer):
        while True:
            event = self._writer_q.get()
            if event is None:
                break
            try:
                writer.handle_event(event)
            except Exception:
                pass
        try:
            writer.finalize(stop_requested=True)
        except Exception:
            pass

    def _stop_writer(self):
        with self._writer_lock:
            writer, self._writer = self._writer, None
        if writer is None:
            return
        try:
            self._writer_q.put(None)
        except Exception:
            pass
        if self._writer_thread:
            try:
                self._writer_thread.join(timeout=10)
            except Exception:
                pass
            self._writer_thread = None
        try:
            writer.finalize(stop_requested=True)
        except Exception:
            pass

    def _pages_list(self):
        try:
            with urllib.request.urlopen(
                    f"http://127.0.0.1:{DEBUG_PORT}/json", timeout=2) as r:
                data = json.loads(r.read().decode("utf-8", "replace"))
            return [p for p in data if p.get("type") == "page"]
        except Exception:
            return []

    @staticmethod
    def _page_ids(pages=None):
        return {
            str(page.get("id"))
            for page in (pages or [])
            if page.get("id")
        }

    def _target_id_for_ws(self, ws_url):
        for page in self._pages_list():
            if page.get("webSocketDebuggerUrl") == ws_url:
                return page.get("id")
        match = re.search(r"/devtools/page/([^/?#]+)", ws_url or "")
        return match.group(1) if match else None

    def _page_ws(self):
        pages = self._pages_list()
        if not pages:
            return None
        return pages[0].get("webSocketDebuggerUrl")

    def _wait_for_new_page(self, before_ids, timeout=1.5):
        """Wait for a popup/new tab opened by the last action and adopt it."""
        deadline = time.time() + max(0.0, float(timeout))
        candidate = None
        while True:
            pages = self._pages_list()
            fresh = [
                page for page in pages
                if page.get("id") not in before_ids
                and page.get("webSocketDebuggerUrl")
            ]
            if fresh:
                nonblank = [
                    page for page in fresh
                    if not str(page.get("url") or "").startswith(
                        ("about:blank", "chrome://newtab")
                    )
                ]
                candidate = (nonblank or fresh)[-1]
                if nonblank:
                    break
            if time.time() >= deadline:
                break
            time.sleep(0.06)
        if not candidate:
            return None
        self._connect(candidate.get("webSocketDebuggerUrl"))
        self._seen_page_ids = self._page_ids(self._pages_list())
        try:
            self._wait_ready(timeout=5)
        except Exception:
            pass
        return candidate

    def _adopt_unseen_page(self, wait=0):
        """Adopt a page target that appeared without an explicit tabs call."""
        pages = self._pages_list()
        unseen = [
            page for page in pages
            if page.get("id") not in self._seen_page_ids
            and page.get("webSocketDebuggerUrl")
        ]
        if not unseen:
            return None
        nonblank = [
            page for page in unseen
            if not str(page.get("url") or "").startswith(
                ("about:blank", "chrome://newtab")
            )
        ]
        page = (nonblank or unseen)[-1]
        self._connect(page.get("webSocketDebuggerUrl"))
        self._seen_page_ids = self._page_ids(self._pages_list())
        if wait:
            try:
                self._wait_ready(timeout=wait)
            except Exception:
                pass
        return page

    def _adopt_notice(self, wait=0):
        page = self._adopt_unseen_page(wait=wait)
        if not page:
            return ""
        return self._popup_notice(page)

    def _popup_notice(self, page=None):
        try:
            url = self._url()
        except Exception:
            url = str((page or {}).get("url") or "")
        try:
            title = self._title()
        except Exception:
            title = str((page or {}).get("title") or "")
        text = f"New tab/popup opened; switched to: {url}"
        if title:
            text += f" ({title})"
        return text

    def _dismiss_dialog(self, dialog, accept=False):
        with self._dialog_lock:
            if self._pending_dialog is not dialog:
                return
            self._pending_dialog = None
            session = self._session
            if session is None:
                return
            try:
                session.call(
                    "Page.handleJavaScriptDialog",
                    {"accept": bool(accept)},
                    timeout=5,
                )
            except Exception:
                pass
            message = str(dialog.get("message") or "")[:200]
            dtype = dialog.get("type") or "dialog"
            self._dialog_note = (
                f"JavaScript {dtype} auto-dismissed"
                + (f": {message}" if message else "")
            )

    def _handle_pending_dialog(self):
        if not self._pending_dialog or not self._session:
            return None
        dialog = self._pending_dialog
        self._dismiss_dialog(dialog)
        return dialog

    def _consume_dialog_note(self):
        note = self._dialog_note
        self._dialog_note = ""
        return note

    def _kill_port(self):
        if os.name == "nt":
            return
        try:
            subprocess.run(
                ["pkill", "-f", f"remote-debugging-port={DEBUG_PORT}"],
                timeout=5, capture_output=True)
        except Exception:
            pass

    @staticmethod
    def _current_proxy_args():
        from src.services.browser_proxy import chrome_proxy_args
        return tuple(chrome_proxy_args())

    @staticmethod
    def _prepare_profile_preferences(profile):
        """Disable Chromium's password-manager prompts in the tool profile."""
        default_dir = os.path.join(str(profile), "Default")
        os.makedirs(default_dir, exist_ok=True)
        prefs_path = os.path.join(default_dir, "Preferences")
        prefs = {}
        try:
            with open(prefs_path, "r", encoding="utf-8") as handle:
                loaded = json.load(handle)
            if isinstance(loaded, dict):
                prefs = loaded
        except (OSError, ValueError):
            prefs = {}
        prefs["credentials_enable_service"] = False
        prefs["credentials_enable_autosignin"] = False
        profile_prefs = prefs.setdefault("profile", {})
        if isinstance(profile_prefs, dict):
            profile_prefs["password_manager_enabled"] = False
            profile_prefs["password_manager_leak_detection"] = False
        autofill = prefs.setdefault("autofill", {})
        if isinstance(autofill, dict):
            autofill["profile_enabled"] = False
            autofill["credit_card_enabled"] = False
        tmp_path = prefs_path + ".tmp"
        try:
            with open(tmp_path, "w", encoding="utf-8") as handle:
                json.dump(prefs, handle, separators=(",", ":"))
            os.replace(tmp_path, prefs_path)
        except OSError:
            try:
                os.remove(tmp_path)
            except OSError:
                pass

    def _launch(self):
        from src.elwand_paths import browser_profile_dir
        from src import process_registry

        self._kill_port()
        profile = str(browser_profile_dir())
        clear_stale_profile_locks(profile)
        self._prepare_profile_preferences(profile)
        proxy_args = list(self._current_proxy_args())
        args = [
            self._browser_path(),
            f"--remote-debugging-port={DEBUG_PORT}",
            "--remote-allow-origins=*",
            f"--user-data-dir={profile}",
            "--new-window", "about:blank",
            "--no-first-run", "--no-default-browser-check",
            "--disable-session-crashed-bubble",
            "--disable-restore-session-state",
            "--disable-save-password-bubble",
            "--disable-features=WelcomePage,ChromeWhatsNewUI,PasswordManagerOnboarding,PasswordManagerEnableAccountStore,PasswordManagerRedesign,PasswordLeakDetection,PasswordManagerLeakDetection",
        ]
        if self._headless:
            args.append("--headless=new")
        if os.environ.get("ELWAND_BROWSER_NO_SANDBOX") == "1" or (
            hasattr(os, "geteuid") and os.geteuid() == 0
        ):
            args.append("--no-sandbox")
        if os.path.exists("/.dockerenv"):
            args.append("--disable-dev-shm-usage")
        args.extend(proxy_args)
        stderr_file = tempfile.TemporaryFile(mode="w+b")
        try:
            self._proc = subprocess.Popen(
                args, stdout=subprocess.DEVNULL, stderr=stderr_file)
        except Exception:
            stderr_file.close()
            raise
        self._proxy_args = tuple(proxy_args)
        self._ensure_capture()
        deadline = time.time() + 20
        ws = None
        while time.time() < deadline:
            ws = self._page_ws()
            if ws:
                break
            time.sleep(0.25)
        if not ws:
            detail = ""
            try:
                stderr_file.seek(0)
                raw = stderr_file.read()[-2000:].decode(
                    "utf-8", "replace").strip()
                if raw:
                    detail = f" Chromium: {raw}"
            except Exception:
                pass
            finally:
                stderr_file.close()
            raise RuntimeError(
                "The browser did not expose a CDP page." + detail)
        stderr_file.close()
        self._connect(ws)
        self._seen_page_ids = self._page_ids(self._pages_list())
        try:
            self._pid = process_registry.register(
                "Browser", detail=f"{'headless' if self._headless else 'visible'} · port {DEBUG_PORT}")
        except Exception:
            self._pid = None

    def _connect(self, ws_url):
        self._preload_id = None
        self._pending_dialog = None
        self._dialog_note = ""
        if self._session:
            try:
                self._session.close()
            except Exception:
                pass
        self._session = _CDPSession(ws_url, on_event=self._on_event)
        self._target_id = self._target_id_for_ws(ws_url)
        self._session.call("Page.enable")
        self._session.call("Network.enable")
        self._session.call("Runtime.enable")

    def _alive(self):
        return bool(self._session and self._session.alive
                    and self._proc and self._proc.poll() is None)

    def _stop(self):
        self._stop_writer()
        if self._session:
            try:
                self._session.close()
            except Exception:
                pass
            self._session = None
        if self._proc:
            try:
                self._proc.terminate()
                self._proc.wait(timeout=5)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
            self._proc = None
        if self._pid is not None:
            try:
                from src import process_registry
                process_registry.finish(self._pid)
            except Exception:
                pass
            self._pid = None
        self._requests = {}
        self._target_id = None
        self._seen_page_ids = set()
        self._pending_dialog = None
        self._dialog_note = ""
        self._proxy_args = None

    def _ensure(self):
        with self._lock:
            desired = self._headless_setting()
            desired_proxy = self._current_proxy_args()
            if (self._alive() and self._headless == desired
                    and self._proxy_args == desired_proxy):
                return
            self._stop()
            self._headless = desired
            self._emit("launch", "starting Chromium (CDP)")
            try:
                self._launch()
            except Exception:
                if not self._headless:
                    self._stop()
                    self._headless = True
                    self._launch()
                else:
                    raise

    def _call(self, method, params=None, timeout=20):
        self._ensure()
        if method != "Page.handleJavaScriptDialog":
            self._handle_pending_dialog()
        return self._session.call(method, params, timeout=timeout)

    # ─── helpers ─────────────────────────────────────────────

    def _eval_value(self, expression, timeout=20):
        res = self._call("Runtime.evaluate", {
            "expression": expression,
            "returnByValue": True,
            "awaitPromise": True,
            "userGesture": True,
        }, timeout=timeout)
        if res.get("exceptionDetails"):
            text = (res["exceptionDetails"].get("text")
                    or "JavaScript error")
            raise RuntimeError(text)
        return (res.get("result") or {}).get("value")

    def _url(self):
        return self._eval_value("location.href") or ""

    def _title(self):
        return self._eval_value("document.title") or ""

    def _wait_ready(self, timeout=_NAV_TIMEOUT):
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                if (self._eval_value("document.readyState") or "") == "complete":
                    time.sleep(0.25)
                    return True
            except Exception:
                pass
            time.sleep(0.15)
        return False

    # ─── navigation ──────────────────────────────────────────

    def open(self, url=None):
        self._ensure()
        if url:
            return self.goto(url)
        return self.status()

    def goto(self, url):
        url = (url or "").strip()
        if not url:
            raise ValueError("URL is required.")
        if not url.startswith(("http://", "https://", "file://")):
            url = "https://" + url
        self._guard_url(url)
        # The browser (and its CDP session) must exist before the recording
        # writer is attached.
        self._ensure()
        before_ids = self._page_ids(self._pages_list())
        # Register before navigating so the document request is already in
        # scope when the capture thread sees it.
        self._register_host(url)
        self._start_writer(url)
        self._emit("goto", "navigating to page", url)
        self._call("Page.navigate", {"url": url})
        self._emit("load", "waiting for document.readyState = complete")
        self._wait_ready()
        notices = []
        new_page = self._wait_for_new_page(before_ids, timeout=0.35)
        if new_page:
            notices.append(self._popup_notice(new_page))
        dialog_note = self._consume_dialog_note()
        if dialog_note:
            notices.append(dialog_note)
        current = self._url() or url
        if current.startswith("chrome-error://"):
            raise RuntimeError(
                f"Navigation failed for {url}: Chromium could not load the "
                "page (network, DNS, TLS or connection error)."
            )
        self._register_host(current)
        title = self._title()
        self._emit("title", title or "untitled", current)
        result = f"Page: {current}  ({title})"
        return result + ("\n" + "\n".join(notices) if notices else "")

    @staticmethod
    def _register_host(url):
        """Register the navigated host (new roots allowed, like webfetch)."""
        try:
            from urllib.parse import urlsplit
            from src.machines import surface
            parts = urlsplit(url)
            scheme = parts.scheme if parts.scheme in ("http", "https") else None
            surface.ensure_host(parts.hostname, source="browser", scheme=scheme,
                                allow_new_root=True)
        except Exception:
            pass

    @staticmethod
    def _guard_url(url):
        # Block local file access from the agent browser.
        if url.startswith("file://"):
            raise ValueError("file:// URLs are not allowed in the browser tool.")

    def back(self):
        note = self._adopt_notice()
        self._eval_value("history.back(); null")
        self._wait_ready(timeout=10)
        result = f"Page: {self._url()}"
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        return result + ("\n" + "\n".join(notes) if notes else "")

    def forward(self):
        note = self._adopt_notice()
        self._eval_value("history.forward(); null")
        self._wait_ready(timeout=10)
        result = f"Page: {self._url()}"
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        return result + ("\n" + "\n".join(notes) if notes else "")

    def reload(self):
        note = self._adopt_notice()
        self._call("Page.reload", {"ignoreCache": False})
        self._wait_ready()
        result = f"Page: {self._url()}"
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        return result + ("\n" + "\n".join(notes) if notes else "")

    def status(self):
        self._ensure()
        pages = self._pages_list()
        lines = [f"Browser: {'headless' if self._headless else 'visible'} · "
                 f"port {DEBUG_PORT} · profile {self._profile()}",
                 f"Page: {self._url()}  ({self._title()})",
                 f"Tabs ({len(pages)}):"]
        for i, page in enumerate(pages):
            active = " *" if page.get("id") == self._target_id else ""
            lines.append(f"  [{i}]{active} {page.get('url', '')}  "
                         f"({page.get('title', '')})")
        return "\n".join(lines)

    @staticmethod
    def _profile():
        try:
            from src.elwand_paths import browser_profile_dir
            return str(browser_profile_dir())
        except Exception:
            return ""

    # ─── snapshots ───────────────────────────────────────────

    def snapshot(self, depth=_DEFAULT_DEPTH, max_nodes=_DEFAULT_NODES):
        note = self._adopt_notice(wait=3)
        data = self._eval_value(
            snapshot_mod.snapshot_js(depth=depth, max_nodes=max_nodes),
            timeout=30)
        text = snapshot_mod.format_snapshot(data)
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        return ("\n".join(notes) + "\n" if notes else "") + text

    def find(self, text, depth=10):
        note = self._adopt_notice(wait=3)
        data = self._eval_value(
            snapshot_mod.snapshot_js(depth=depth, max_nodes=800), timeout=30)
        result = snapshot_mod.find_in_snapshot(data, text)
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        return ("\n".join(notes) + "\n" if notes else "") + result

    def content(self, limit=_MAX_CONTENT):
        note = self._adopt_notice(wait=3)
        text = self._eval_value(
            "(() => document.body ? document.body.innerText : '')()",
            timeout=30) or ""
        text = str(text)
        if len(text) > limit:
            text = text[:limit] + "\n... (content truncated)"
        title = self._title()
        url = self._url()
        header = f"Page: {url}" + (f"  ({title})" if title else "")
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        return ("\n".join(notes) + "\n" if notes else "") + header + "\n\n" + text.strip()

    def evaluate(self, js):
        if not js:
            raise ValueError("JavaScript is required.")
        note = self._adopt_notice(wait=3)
        value = self._eval_value(js, timeout=30)
        if value is None:
            text = "null"
        elif isinstance(value, (dict, list)):
            text = json.dumps(value, ensure_ascii=False, indent=2)
        else:
            text = str(value)
        if len(text) > _MAX_EVAL:
            text = text[:_MAX_EVAL] + "\n... (truncated)"
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        return ("\n".join(notes) + "\n" if notes else "") + text

    # ─── interaction ─────────────────────────────────────────

    def _rect(self, ref=None, selector=None, text=None):
        target = snapshot_mod.json_target(ref, selector, text)
        js = _TARGET_JS.replace("__TARGET__", target)
        return self._eval_value(js, timeout=15)

    def _require_rect(self, ref=None, selector=None, text=None):
        rect = self._rect(ref, selector, text)
        if not rect:
            target = ref or selector or text or "?"
            raise RuntimeError(f"Element not found: {target}")
        return rect

    def _click_at(self, rect):
        x, y = float(rect["x"]), float(rect["y"])
        self._call("Input.dispatchMouseEvent", {
            "type": "mouseMoved", "x": x, "y": y})
        self._call("Input.dispatchMouseEvent", {
            "type": "mousePressed", "x": x, "y": y,
            "button": "left", "buttons": 1, "clickCount": 1})
        self._call("Input.dispatchMouseEvent", {
            "type": "mouseReleased", "x": x, "y": y,
            "button": "left", "buttons": 0, "clickCount": 1})

    def click(self, ref=None, selector=None, text=None):
        note = self._adopt_notice(wait=2)
        before_ids = self._page_ids(self._pages_list())
        rect = self._require_rect(ref, selector, text)
        self._click_at(rect)
        time.sleep(0.4)
        new_page = self._wait_for_new_page(before_ids, timeout=0.35)
        notices = []
        if note:
            notices.append(note)
        if new_page:
            notices.append(self._popup_notice(new_page))
        try:
            current = self._url()
        except Exception:
            current = ""
        dialog_note = self._consume_dialog_note()
        if dialog_note:
            notices.append(dialog_note)
        result = f"Clicked {ref or selector or text}. Page: {current}"
        return result + ("\n" + "\n".join(notices) if notices else "")

    def fill(self, text_value, ref=None, selector=None):
        note = self._adopt_notice(wait=2)
        target = snapshot_mod.json_target(ref, selector, None)
        js = _FOCUS_JS.replace("__TARGET__", target)
        if not self._eval_value(js, timeout=15):
            raise RuntimeError(f"Element not found: {ref or selector}")
        self._call("Input.insertText", {"text": str(text_value or "")})
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        result = f"Filled {ref or selector}."
        return result + ("\n" + "\n".join(notes) if notes else "")

    def type_text(self, text):
        note = self._adopt_notice(wait=2)
        self._call("Input.insertText", {"text": str(text or "")})
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        result = "Typed."
        return result + ("\n" + "\n".join(notes) if notes else "")

    def press(self, key):
        key = (key or "Enter").strip()
        if not key:
            raise ValueError("Key is required.")
        note = self._adopt_notice(wait=2)
        before_ids = self._page_ids(self._pages_list())
        vk = _KEYS.get(key, ord(key[0].upper()) if len(key) == 1 else 0)
        text = ""
        if key == "Enter":
            text = "\r"
        elif key == "Tab":
            text = "\t"
        elif key == "Space":
            text = " "
        elif len(key) == 1:
            text = key
        base = {"key": key, "code": key, "windowsVirtualKeyCode": vk,
                "nativeVirtualKeyCode": vk}
        down = dict(base, type="keyDown")
        if text:
            down["text"] = text
        self._call("Input.dispatchKeyEvent", down)
        self._call("Input.dispatchKeyEvent", dict(base, type="keyUp"))
        time.sleep(0.2)
        new_page = self._wait_for_new_page(before_ids, timeout=0.35)
        notices = [n for n in (
            note,
            self._popup_notice(new_page) if new_page else "",
            self._consume_dialog_note(),
        ) if n]
        result = f"Pressed {key}."
        return result + ("\n" + "\n".join(notices) if notices else "")

    def select(self, value, ref=None, selector=None):
        note = self._adopt_notice(wait=2)
        target = snapshot_mod.json_target(ref, selector, None)
        js = (_SELECT_JS.replace("__TARGET__", target)
              .replace("__VALUE__", json.dumps(str(value or ""))))
        if not self._eval_value(js, timeout=15):
            raise RuntimeError(f"Select not found: {ref or selector}")
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        result = f"Selected {value}."
        return result + ("\n" + "\n".join(notes) if notes else "")

    def hover(self, ref=None, selector=None, text=None):
        note = self._adopt_notice(wait=2)
        rect = self._require_rect(ref, selector, text)
        self._call("Input.dispatchMouseEvent", {
            "type": "mouseMoved",
            "x": float(rect["x"]), "y": float(rect["y"])})
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        result = f"Hovering {ref or selector or text}."
        return result + ("\n" + "\n".join(notes) if notes else "")

    def scroll(self, delta=600):
        note = self._adopt_notice(wait=2)
        try:
            delta = int(delta)
        except (TypeError, ValueError):
            delta = 600
        self._eval_value(f"window.scrollBy(0, {delta}); null")
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        result = f"Scrolled {delta}px."
        return result + ("\n" + "\n".join(notes) if notes else "")

    @staticmethod
    def _screenshot_path(path=None):
        from src.elwand_paths import cache_dir
        from src import permissions
        if not path:
            path = os.path.join(str(cache_dir()),
                                f"browser_{int(time.time())}.png")
        return permissions.require("write", path, tool="browser")

    def screenshot(self, path=None):
        note = self._adopt_notice(wait=2)
        res = self._call("Page.captureScreenshot", {"format": "png"})
        data = res.get("data")
        if not data:
            raise RuntimeError("Screenshot failed.")
        path = self._screenshot_path(path)
        directory = os.path.dirname(path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        with open(path, "wb") as f:
            f.write(base64.b64decode(data))
        dialog_note = self._consume_dialog_note()
        notes = [n for n in (note, dialog_note) if n]
        result = f"Screenshot saved: {path}"
        return result + ("\n" + "\n".join(notes) if notes else "")

    # ─── API collector ───────────────────────────────────────

    def preload(self, script=None):
        """Install the API collector before the page code runs and reload."""
        self._ensure()
        self._adopt_unseen_page()
        if self._preload_id:
            try:
                self._call("Page.removeScriptToEvaluateOnNewDocument",
                           {"identifier": self._preload_id})
            except Exception:
                pass
            self._preload_id = None
        self._emit("preload", "installing API collector")
        result = self._call("Page.addScriptToEvaluateOnNewDocument",
                            {"source": script or COLLECTOR_JS})
        self._preload_id = (result or {}).get("identifier")
        self._call("Page.reload", {"ignoreCache": False})
        self._emit("load", "waiting for document.readyState = complete")
        self._wait_ready()
        return f"API collector installed. Page: {self._url()}"

    def api_log(self, limit=250):
        note = self._adopt_notice(wait=2)
        entries = self._eval_value("window.__elwand_api_log || []", timeout=30)
        if not isinstance(entries, list):
            entries = []
        if not entries:
            return ("No API calls captured. Run 'preload' before loading the "
                    "app, then interact with the page and call 'api_log'.")
        unique = {}
        order = []
        for entry in entries[:limit]:
            try:
                method = str(entry.get("method") or "GET").upper()
                url = str(entry.get("url") or "")
                status = entry.get("status")
                body = entry.get("body")
            except AttributeError:
                continue
            key = (method, url)
            if key in unique:
                unique[key]["count"] += 1
                if status and not unique[key]["status"]:
                    unique[key]["status"] = status
                continue
            unique[key] = {"method": method, "url": url, "status": status,
                           "body": body, "kind": entry.get("kind", ""),
                           "count": 1}
            order.append(key)
        lines = [f"API calls ({len(entries)} captured, {len(order)} unique):"]
        for key in order[:limit]:
            item = unique[key]
            status = item["status"] if item["status"] is not None else "?"
            line = f"  [{item['method']} {status}] {item['url']}"
            if item["count"] > 1:
                line += f"  x{item['count']}"
            if item["kind"]:
                line += f"  ({item['kind']})"
            lines.append(line)
            if item["body"]:
                body = " ".join(str(item["body"]).split())[:300]
                lines.append(f"    body: {body}")
        text = "\n".join(lines)
        if len(text) > 14000:
            text = text[:14000] + "\n... (truncated)"
        return (note + "\n" if note else "") + text

    # ─── cookies ────────────────────────────────────────────

    def _cookie_host(self, domain=None):
        if domain:
            return str(domain).strip().lstrip(".").lower()
        try:
            from urllib.parse import urlsplit
            return (urlsplit(self._url()).hostname or "").lower()
        except Exception:
            return ""

    @staticmethod
    def _cookie_matches(host, cookie_domain):
        d = (cookie_domain or "").lstrip(".").lower()
        if not d:
            return False
        return host == d or host.endswith("." + d)

    def _all_cookies(self):
        res = self._call("Storage.getCookies", {})
        items = (res or {}).get("cookies")
        if items is None:
            res = self._call("Network.getAllCookies", {})
            items = (res or {}).get("cookies", [])
        return items or []

    def cookies(self, cookie_action="get", domain=None, all_cookies=False,
                cookies=None):
        """Get/set/delete/clear browser cookies (including HttpOnly)."""
        action = (cookie_action or "get").lower()
        if action == "get":
            return self._cookies_get(domain, all_cookies)
        if action == "set":
            return self._cookies_set(cookies, domain)
        if action == "delete":
            return self._cookies_delete(cookies, domain, all_cookies)
        if action == "clear":
            return self._cookies_clear(domain, all_cookies)
        raise ValueError("cookie_action must be get, set, delete or clear.")

    def _cookies_get(self, domain, all_cookies):
        self._ensure()
        host = self._cookie_host(domain)
        selected = []
        for c in self._all_cookies():
            if all_cookies or not host or self._cookie_matches(
                    host, c.get("domain")):
                selected.append(c)
        if not selected:
            where = "all domains" if all_cookies else (host or "the current page")
            return f"No cookies for {where}."
        lines = [f"Cookies ({len(selected)}):"]
        for c in selected:
            attrs = [f"domain={c.get('domain') or ''}",
                     f"path={c.get('path') or '/'}"]
            if c.get("secure"):
                attrs.append("secure")
            if c.get("httpOnly"):
                attrs.append("httpOnly")
            if c.get("sameSite"):
                attrs.append(f"sameSite={c['sameSite']}")
            expires = c.get("expires")
            if isinstance(expires, (int, float)) and expires > 0:
                attrs.append(f"expires={int(expires)}")
            lines.append(f"  {c.get('name')}={c.get('value')}  "
                         f"[{', '.join(attrs)}]")
        header = "; ".join(f"{c.get('name')}={c.get('value')}"
                           for c in selected)
        if len(header) > 8000:
            header = header[:8000] + "..."
        lines.append("")
        lines.append("Cookie header (pass as webfetch headers.Cookie):")
        lines.append(header)
        text = "\n".join(lines)
        if len(text) > 12000:
            text = text[:12000] + "\n... (truncated)"
        return text

    def _cookies_set(self, cookies, domain):
        self._ensure()
        if not isinstance(cookies, list) or not cookies:
            raise ValueError("cookies must be a non-empty array of objects.")
        page_url = self._url()
        ok = []
        failed = []
        same_site = {"strict": "Strict", "lax": "Lax", "none": "None"}
        for item in cookies:
            if not isinstance(item, dict) or not item.get("name"):
                failed.append("invalid entry (name required)")
                continue
            name = str(item["name"])
            params = {"name": name, "value": str(item.get("value", ""))}
            if item.get("url"):
                params["url"] = str(item["url"])
            elif item.get("domain"):
                params["domain"] = str(item["domain"])
                params["path"] = str(item.get("path") or "/")
            elif page_url.startswith(("http://", "https://")):
                params["url"] = page_url
            else:
                failed.append(f"{name}: no url/domain (open a page first)")
                continue
            if "secure" in item:
                params["secure"] = bool(item["secure"])
            if "httpOnly" in item:
                params["httpOnly"] = bool(item["httpOnly"])
            if item.get("sameSite"):
                value = same_site.get(str(item["sameSite"]).strip().lower())
                if value is None:
                    failed.append(f"{name}: sameSite must be Strict, Lax or None")
                    continue
                params["sameSite"] = value
            if item.get("expires") is not None:
                try:
                    params["expires"] = float(item["expires"])
                except (TypeError, ValueError):
                    failed.append(f"{name}: expires must be a Unix timestamp")
                    continue
            try:
                res = self._call("Network.setCookie", params)
                if res and res.get("success") is False:
                    failed.append(f"{name}: rejected")
                else:
                    ok.append(name)
            except Exception as e:
                failed.append(f"{name}: {e}")
        lines = []
        if ok:
            lines.append("Cookies set: " + ", ".join(ok))
        if failed:
            lines.append("Failed: " + "; ".join(failed))
        lines.append("Reload the page if it was already loaded.")
        return "\n".join(lines)

    def _cookies_delete(self, cookies, domain, all_cookies):
        self._ensure()
        host = self._cookie_host(domain)
        entries = []
        names = []
        if isinstance(cookies, list):
            for item in cookies:
                if isinstance(item, str):
                    names.append(item)
                elif isinstance(item, dict) and item.get("name"):
                    entries.append(item)
        targets = entries or [{"name": n} for n in names]
        if not targets:
            for c in self._all_cookies():
                if all_cookies or (host and self._cookie_matches(
                        host, c.get("domain"))):
                    targets.append({"name": c.get("name"),
                                    "domain": c.get("domain"),
                                    "path": c.get("path")})
        if not targets:
            return "No matching cookies to delete."
        deleted = []
        failed = []
        page_url = self._url()
        for item in targets:
            params = {"name": str(item.get("name") or "")}
            if not params["name"]:
                continue
            if item.get("url"):
                params["url"] = str(item["url"])
            elif item.get("domain"):
                params["domain"] = str(item["domain"])
                if item.get("path"):
                    params["path"] = str(item["path"])
            elif page_url.startswith(("http://", "https://")):
                params["url"] = page_url
            try:
                self._call("Network.deleteCookies", params)
                deleted.append(params["name"])
            except Exception as e:
                failed.append(f"{params['name']}: {e}")
        lines = []
        if deleted:
            lines.append("Cookies deleted: " + ", ".join(deleted))
        if failed:
            lines.append("Failed: " + "; ".join(failed))
        return "\n".join(lines) or "No cookies deleted."

    def _cookies_clear(self, domain, all_cookies):
        self._ensure()
        host = self._cookie_host(domain)
        if all_cookies or not host:
            self._call("Storage.clearCookies", {})
            return "All browser cookies cleared."
        return self._cookies_delete([], domain, False)

    # ─── tabs ────────────────────────────────────────────────

    def tabs(self, tab_action="list", index=0):
        action = (tab_action or "list").lower()
        pages = self._pages_list()
        if action == "list":
            if not pages:
                return "No tabs."
            lines = [f"Tabs ({len(pages)}):"]
            for i, page in enumerate(pages):
                lines.append(f"  [{i}] {page.get('url', '')}  "
                             f"({page.get('title', '')})")
            return "\n".join(lines)
        if action == "select":
            if index < 0 or index >= len(pages):
                raise RuntimeError(f"No tab {index}.")
            ws = pages[index].get("webSocketDebuggerUrl")
            if not ws:
                raise RuntimeError("Tab has no CDP endpoint.")
            self._connect(ws)
            self._seen_page_ids = self._page_ids(self._pages_list())
            return f"Active tab [{index}]: {pages[index].get('url', '')}"
        if action == "new":
            self._new_tab()
            pages = self._pages_list()
            if pages:
                self._connect(pages[-1].get("webSocketDebuggerUrl"))
            self._seen_page_ids = self._page_ids(pages)
            return "New tab."
        if action == "close":
            if not pages:
                return "No tabs."
            idx = min(max(index, 0), len(pages) - 1)
            target_id = pages[idx].get("id")
            try:
                urllib.request.urlopen(
                    f"http://127.0.0.1:{DEBUG_PORT}/json/close/{target_id}",
                    timeout=3)
            except Exception:
                try:
                    self._call("Target.closeTarget", {"targetId": target_id})
                except Exception:
                    pass
            time.sleep(0.4)
            remaining = self._pages_list()
            if remaining:
                # Prefer keeping a neighboring tab active instead of jumping
                # back to the first one when closing a popped-up tab.
                neighbor = remaining[min(idx, len(remaining) - 1)]
                self._connect(neighbor.get("webSocketDebuggerUrl"))
            else:
                self._new_tab()
                remaining = self._pages_list()
                if remaining:
                    self._connect(remaining[0].get("webSocketDebuggerUrl"))
            self._seen_page_ids = self._page_ids(remaining)
            return f"Closed tab [{idx}]."
        raise ValueError(f"Unknown tabs action: {tab_action}")

    def _new_tab(self):
        try:
            req = urllib.request.Request(
                f"http://127.0.0.1:{DEBUG_PORT}/json/new?about:blank",
                method="PUT")
            urllib.request.urlopen(req, timeout=3)
        except Exception:
            try:
                self._call("Target.createTarget", {"url": "about:blank"})
            except Exception:
                pass

    # ─── shutdown ────────────────────────────────────────────

    def close(self):
        with self._lock:
            self._stop()
            self._headless = None
        return "Browser closed."

    def shutdown(self):
        with self._lock:
            self._shutdown = True
            self._stop()
            self._headless = None
        if self._capture_thread:
            try:
                self._capture_q.put(None)
            except Exception:
                pass
            self._capture_thread = None


_engine = None
_engine_lock = threading.Lock()


def get_engine():
    global _engine
    with _engine_lock:
        if _engine is None:
            _engine = BrowserEngine()
        return _engine


def shutdown():
    global _engine
    with _engine_lock:
        engine = _engine
        _engine = None
    if engine is not None:
        try:
            engine.shutdown()
        except Exception:
            pass
