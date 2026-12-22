# Vendored Elwand engine

This directory is a read-only snapshot of the upstream Elwand engine used by
the Nice Elwand UI bridge.

- Upstream: https://github.com/ArtesOscuras/Elwand
- Commit: `834254a` (`Remote mobile API: HTTP+SSE server, pairing and compaction`)
- Snapshot date: 2026-12-07
- Strategy: `git clone --depth 1` from the upstream checkout

The upstream checkout remains the source of truth and is never modified by
this project. Changes made here are limited to extracting headless services
from GUI-coupled code. Keep a record of every extracted service so the copy
can be diffed against upstream.

## Local changes

- `src/services/scanner_service.py`: extracted `_on_host_discovered` and
  `_identify` from the Tk `App` class into a headless service.
- `src/gui/app.py`: now delegates host discovery/identification to
  `ScannerService`; the Tk event bus receives the same events as before.
- `src/services/__init__.py`: shared services package.
- `src/services/delete_service.py`: binds the original `App._cmd_delete*`
  methods to a headless console so the bridge executes the same deletion
  rules (`delete all`, `delete machine all`, per-kind `all`, dbs/cache/wifi...).
- `src/services/browser_proxy.py`: shared Chromium `--proxy-server` and CA SPKI
  arguments for the webrecorder and browser agent, so browser traffic uses the
  mandatory Elwand recording proxy.
- `src/tools/webrecorder/recorder.py`: webrecorder robustness. It now kills a
  stale Chrome that owns the fixed `chrome_profile` (the old `pkill` pattern
  started with `--` and was parsed as an option), waits for the profile lock to
  release, picks a free CDP port instead of always using 9222, records Chrome's
  stderr, and always kills the browser on exit.
- `src/tools/webrecorder/recorder.py`: CDP navigation storage removed. The
  webrecorder still drives Chrome over CDP, but writes no request/response
  files or navigation JSON; the internal proxy is the only traffic store.
- `src/tools/browser/engine.py`: the agent browser no longer creates CDP
  navigation stores either; HTTP(S) evidence lives only in the proxy DB.
- `src/services/browser_proxy.py`: Chromium receives `--proxy-server=<url>`
  (the space-separated form was ignored), so browser traffic reaches the proxy.
