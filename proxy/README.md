# Internal traffic proxy

Elwand routes every outbound HTTP(S) client through a local mitmproxy instance:

- user tools (fuzzer, webrecorder, web-aware tools)
- agent tools (`webfetch`, curl_cffi requests, ...)
- agent bash commands (HTTP_PROXY/HTTPS_PROXY/ALL_PROXY + CA environment)
- Chromium launched by the agent and by the webrecorder

Each active session records into:

```
<session>/traffic/traffic.dbs
<session>/traffic/blobs/
```

`server/proxy_service.py` starts one proxy per active session. The Tk/React app
never talks to targets directly: the server sets the standard proxy and CA
environment variables for child processes and HTTP libraries.

Install the proxy runtime once:

```bash
./proxy/setup.sh
```

The CA lives under `~/.local/share/elwand/proxy/`. Keep the private key private:
only the proxy process needs it.
