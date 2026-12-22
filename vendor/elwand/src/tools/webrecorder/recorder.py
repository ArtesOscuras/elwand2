import base64
import json
import os
import socket
import subprocess
import threading
import time
import urllib.request

from src.tools.scanner.identifier import _dbg
from .cdp import CDPClient

from src.elwand_paths import chrome_profile_dir as _chrome_profile_dir
from src import process_registry

DEBUG_PORT = 9222
USER_DATA_DIR = str(_chrome_profile_dir())


def _free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class Recorder:
    def __init__(self, target, browser_path, on_log=None, navigation_name=None, scope=None,
                 review_mode=False, on_review_request=None):
        self._target = target
        self._browser_path = browser_path
        self._on_log = on_log
        self._navigation_name = navigation_name or target
        self._scope = scope
        self._review_mode = review_mode
        self._on_review_request = on_review_request
        self._browser_proc = None
        self._cdp = None
        self._debug_port = DEBUG_PORT
        self._stop_flag = threading.Event()
        self._thread = None

    def start(self):
        pid = process_registry.register(
            "Webrecorder", detail=self._target)

        def _wrap():
            try:
                self._run()
            finally:
                process_registry.finish(pid)

        self._thread = threading.Thread(target=_wrap, daemon=True)
        self._thread.start()

    def stop(self):
        self._stop_flag.set()

    def is_running(self):
        return self._thread is not None and self._thread.is_alive()

    def _log(self, text, color=None):
        if self._on_log:
            self._on_log(text, color)

    def _run(self):
        url = self._target if "://" in self._target else f"http://{self._target}"
        _dbg(f"[webrecorder] target={self._target} navigation={self._navigation_name} browser={self._browser_path}")

        self._log(f"\nStarting webrecorder: {self._target}\n", "info")

        try:
            import urllib.request
            # A previous recorder or browser may still own the fixed profile.
            # Kill it by profile as well as by the old debug port; otherwise a
            # new Chrome invocation attaches to that process and never opens CDP.
            try:
                old = urllib.request.urlopen(f"http://127.0.0.1:{DEBUG_PORT}/json/version", timeout=1)
                old.close()
                self._log(f"Port {DEBUG_PORT} busy, killing previous instance...\n", "warning")
                subprocess.run(["pkill", "-f", f"remote-debugging-port={DEBUG_PORT}"],
                               timeout=5, capture_output=True)
            except Exception:
                pass
            subprocess.run(["pkill", "-f", f"user-data-dir={USER_DATA_DIR}"],
                           timeout=5, capture_output=True)
            time.sleep(1.0)
            self._clear_profile_locks()

            self._debug_port = _free_port()
            from src.services.browser_proxy import chrome_proxy_args

            browser_args = [
                self._browser_path,
                f"--remote-debugging-port={self._debug_port}",
                "--remote-allow-origins=*",
                f"--user-data-dir={USER_DATA_DIR}",
                "--new-window", "about:blank",
                "--no-first-run", "--no-default-browser-check",
                "--disable-session-crashed-bubble",
                "--disable-restore-session-state",
                "--disable-features=WelcomePage,ChromeWhatsNewUI",
            ]
            browser_args.extend(chrome_proxy_args())
            if hasattr(os, "geteuid") and os.geteuid() == 0:
                browser_args.append("--no-sandbox")
            chrome_log_path = os.path.join(USER_DATA_DIR, "webrecorder_chrome.log")
            chrome_log = open(chrome_log_path, "ab", buffering=0)
            self._browser_proc = subprocess.Popen(
                browser_args,
                stdout=chrome_log,
                stderr=subprocess.STDOUT,
            )
            chrome_log.close()

            time.sleep(2)

            cdp_url = self._get_cdp_url()
            _dbg(f"[webrecorder] cdp_url={cdp_url}")
            if not cdp_url:
                detail = ""
                try:
                    with open(chrome_log_path, "r", errors="replace") as handle:
                        lines = handle.readlines()[-6:]
                    detail = "\n" + "".join(lines).strip()
                except OSError:
                    pass
                self._log(
                    f"Could not connect to browser CDP on port {self._debug_port}"
                    f" (profile {USER_DATA_DIR}){detail}\n",
                    "error",
                )
                return

            self._cdp = CDPClient(cdp_url)

            self._log("Browser active — navigate freely. Use 'webrecorder stop' when done.\n")
            self._log("HTTP(S) traffic is recorded by the internal proxy; open Tools → Traffic to review it.\n")

            cdp_commands = [
                ("Network.enable", {"maxTotalBufferSize": 200000000,
                                     "maxResourceBufferSize": 100000000,
                                     "maxPostDataSize": 1048576}),
                ("Network.setCacheDisabled", {"cacheDisabled": True}),
                ("Page.enable", {}),
                ("Security.enable", {}),
                ("Network.setBypassServiceWorker", {"bypass": True}),
            ]
            for cmd, cmd_params in cdp_commands:
                self._cdp.send(cmd, cmd_params)

            if self._review_mode:
                _dbg("[review] sending Fetch.enable (Document/XHR/Fetch, both stages)")
                self._cdp.send("Fetch.enable", {
                    "patterns": [
                        {"urlPattern": "*", "requestStage": "Request", "resourceType": "Document"},
                        {"urlPattern": "*", "requestStage": "Request", "resourceType": "XHR"},
                        {"urlPattern": "*", "requestStage": "Request", "resourceType": "Fetch"},
                        {"urlPattern": "*", "requestStage": "Response", "resourceType": "Document"},
                        {"urlPattern": "*", "requestStage": "Response", "resourceType": "XHR"},
                        {"urlPattern": "*", "requestStage": "Response", "resourceType": "Fetch"},
                    ],
                })
                self._log("Review mode enabled (Document, XHR, Fetch)\n", "info")

            self._cdp.send("Page.navigate", {"url": url})

            for event in self._cdp.events():
                if self._stop_flag.is_set():
                    break
                method = event.get("method")
                params = event.get("params", {})
                if self._review_mode and method == "Fetch.requestPaused":
                    self._review_paused(params, "")

        except Exception as e:
            _dbg(f"[webrecorder] error: {e}")
            self._log(f"Recorder error: {e}\n", "error")
        finally:
            if self._cdp:
                try:
                    self._cdp.close()
                except Exception:
                    pass
            self._cdp = None
            self.kill_browser()

    def _review_paused(self, params, tdir):
        _dbg(f"[review] requestPaused: url={params.get('request',{}).get('url','')[:60]} stage={'Response' if 'responseStatusCode' in params else 'Request'} resourceType={params.get('resourceType','')}")
        if self._on_review_request:
            req = params.get("request", {})
            iid = params.get("requestId", "")
            frame_id = params.get("frameId", "")
            req_url = req.get("url", "")
            req_method = req.get("method", "GET")
            req_headers = dict(req.get("headers", {}))
            req_body = req.get("postData", "")
            res_type = params.get("resourceType", "")
            net_id = params.get("networkId", "")
            stage = "Response" if "responseStatusCode" in params else "Request"
            resp_status = params.get("responseStatusCode")
            resp_status_text = params.get("responseStatusText", "")
            resp_headers_list = params.get("responseHeaders", [])
            resp_headers = {h["name"]: h["value"] for h in resp_headers_list} if resp_headers_list else {}
            resp_body = ""
            resp_body_raw = None
            resp_was_base64 = False
            if stage == "Response":
                try:
                    result = self._cdp.call("Fetch.getResponseBody", {"requestId": iid})
                    if result:
                        raw = result.get("body", "")
                        resp_was_base64 = result.get("base64Encoded", False)
                        resp_body_raw = raw
                        if resp_was_base64:
                            resp_body = base64.b64decode(raw).decode(errors="replace")
                        else:
                            resp_body = raw
                except Exception as e:
                    _dbg(f"[review] getResponseBody error: {e}")
            send_it = threading.Event()
            _s = stage
            _rt = res_type
            _fid = frame_id
            _tdir = tdir
            _resp_status = resp_status
            _resp_text = resp_status_text
            _resp_headers = resp_headers
            _resp_body_orig = resp_body
            _resp_body_raw = resp_body_raw
            _resp_was_base64 = resp_was_base64

            def on_send(url=None, method=None, headers=None, body=None):
                try:
                    if _s == "Response":
                        if body is None:
                            self._cdp.send("Fetch.continueRequest", {"requestId": iid})
                        elif _rt == "Document":
                            self._cdp.send("Fetch.continueRequest", {"requestId": iid})
                            _dbg(f"[review] Document modified, setDocumentContent len={len(body)}")
                            time.sleep(0.1)
                            self._cdp.send("Page.setDocumentContent", {"frameId": _fid, "html": body})
                        else:
                            body_bytes = body.encode("utf-8")
                            body_enc = base64.b64encode(body_bytes).decode()
                            f_params = {"requestId": iid,
                                         "responseCode": _resp_status or 200,
                                         "responsePhrase": _resp_text or "OK",
                                         "body": body_enc}
                            merged = dict(_resp_headers or {})
                            if headers:
                                merged.update(headers)
                            clean = {}
                            for k, v in merged.items():
                                kl = k.lower()
                                if kl not in ("content-encoding", "transfer-encoding"):
                                    clean[k] = v
                            clean["Content-Length"] = str(len(body_bytes))
                            f_params["responseHeaders"] = [{"name": k, "value": v} for k, v in clean.items()]
                            _dbg(f"[review] fulfill: {len(clean)} headers, Content-Length={clean['Content-Length']}")
                            self._cdp.send("Fetch.fulfillRequest", f_params)
                            time.sleep(0.2)
                            _dbg(f"[review] fulfill: {len(clean)} headers={list(clean.keys())}, body_len={len(body_enc)}")
                            try:
                                with open(os.path.join(_tdir, "body_original.txt"), "w", encoding="utf-8") as f:
                                    f.write(_resp_body_orig or "")
                                with open(os.path.join(_tdir, "body_modified.txt"), "w", encoding="utf-8") as f:
                                    f.write(body)
                            except Exception:
                                pass
                    else:
                        cr_params = {"requestId": iid}
                        if url is not None:
                            cr_params["url"] = url
                        if method is not None:
                            cr_params["method"] = method
                        if headers:
                            cr_params["headers"] = [{"name": k, "value": v} for k, v in headers.items()]
                        if body is not None:
                            cr_params["postData"] = body
                        self._cdp.send("Fetch.continueRequest", cr_params)
                except Exception as e:
                    _dbg(f"[review] on_send error: {e}")
                    pass
                send_it.set()

            _dbg(f"[review] calling on_review_request")
            self._on_review_request(req_url, req_method, req_headers,
                                    req_body, res_type, net_id, stage, on_send,
                                    resp_status, resp_status_text, resp_headers,
                                    resp_body)
            _dbg(f"[review] back from on_review_request")
            send_it.wait()
            _dbg(f"[review] send_it done")


    def _get_cdp_url(self):
        for _ in range(20):
            try:
                resp = urllib.request.urlopen(f"http://127.0.0.1:{self._debug_port}/json", timeout=2)
                data = json.loads(resp.read())
                for page in data:
                    if page.get("type") == "page":
                        return page.get("webSocketDebuggerUrl")
            except Exception:
                time.sleep(0.5)
        return None

    def _clear_profile_locks(self):
        for lock_name in ("SingletonLock", "SingletonSocket", "SingletonCookie"):
            try:
                os.unlink(os.path.join(USER_DATA_DIR, lock_name))
            except OSError:
                pass

    def kill_browser(self):
        if self._browser_proc:
            try:
                self._browser_proc.kill()
                self._browser_proc.wait(timeout=3)
            except Exception:
                pass
            self._browser_proc = None
        self._clear_profile_locks()
