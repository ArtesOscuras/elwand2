"""Headless adapter for the original ``delete`` command family.

The deletion semantics live in ``src/gui/app.py``. Rather than duplicating the
dozens of rules (``all``, per-kind ``all``, file locations, database cleanup,
wifi cache, providers...), this adapter binds the original methods to a small
headless host object with a console-shaped sink.

The bridge uses it for console mutations; the Tk app keeps calling its own
bound methods, so both frontends execute exactly the same code.
"""

from __future__ import annotations

from src.gui.app import App
from src.machines import store as machine_store


class _HeadlessConsole:
    def __init__(self):
        self.lines: list[dict] = []

    def _add(self, tone: str, text) -> None:
        value = str(text)
        if value:
            self.lines.append({"text": value, "tone": tone})

    def body(self, text):
        self._add("muted", text)

    def info(self, text):
        self._add("muted", text)

    def success(self, text):
        self._add("ok", text)

    def warning(self, text):
        self._add("warn", text)

    def error(self, text):
        self._add("err", text)

    def after(self, _ms, fn, *args):
        try:
            fn(*args)
        except Exception:
            pass


_DELETE_METHODS = (
    "_cmd_delete",
    "_cmd_delete_all",
    "_cmd_delete_cache",
    "_cmd_delete_credential",
    "_cmd_delete_creds",
    "_cmd_delete_dbs",
    "_cmd_delete_dictionary",
    "_cmd_delete_domain",
    "_cmd_delete_handshake",
    "_cmd_delete_hash",
    "_cmd_delete_inventory",
    "_cmd_delete_machine",
    "_cmd_delete_navigation_single",
    "_cmd_delete_password",
    "_cmd_delete_people",
    "_cmd_delete_poc",
    "_cmd_delete_provider",
    "_cmd_delete_report",
    "_cmd_delete_rule",
    "_cmd_delete_shell",
    "_cmd_delete_user",
    "_cmd_delete_wifi",
)


class DeleteService:
    def __init__(self):
        self.console = _HeadlessConsole()
        self._poc_reads: dict = {}
        self._report_reads: dict = {}
        self._file_reads: dict = {}

    def run(self, args) -> list[dict]:
        self.console.lines = []
        self._cmd_delete([str(item) for item in args])
        # The original GUI relies on the machine autosave thread; the headless
        # bridge does not run that thread, so persist removals explicitly.
        try:
            machine_store.save()
        except Exception:
            pass
        return self.console.lines

    # Session deletion is owned by SessionStore in the bridge; keep the
    # original dispatcher from trying to use Tk-only session helpers.
    def _cmd_delete_session(self, _args):
        self.console.error(
            "Session deletion is handled by the session manager."
        )


for _name in _DELETE_METHODS:
    setattr(DeleteService, _name, getattr(App, _name))
