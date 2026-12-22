"""Feed captured proxy traffic into the Elwand inventory.

The proxy is the only traffic store now, so endpoint discovery must also come
from it. This background importer reads new rows from the active session's
``traffic.dbs`` and calls the original ``surface.record_url`` logic.

``surface.record_url(source="proxy")`` only records paths under hosts that are
already in scope: it can add ``/login`` to an existing ``artesoscuras.org`` but
does not create unrelated root domains from Chrome background traffic.
"""

from __future__ import annotations

import sqlite3
import threading
from pathlib import Path


class TrafficIngest:
    def __init__(self, store, interval: float = 2.0):
        self.store = store
        self.interval = interval
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_rowid: dict[str, int] = {}

    def start(self) -> "TrafficIngest":
        if self._thread is not None and self._thread.is_alive():
            return self
        self._thread = threading.Thread(
            target=self._loop, name="traffic-ingest", daemon=True
        )
        self._thread.start()
        return self

    def stop(self) -> None:
        self._stop.set()
        thread = self._thread
        if thread is not None:
            thread.join(timeout=3)

    def _loop(self) -> None:
        while not self._stop.wait(self.interval):
            try:
                self.tick()
            except Exception:
                pass

    def tick(self) -> None:
        session_id = self.store.active_id()
        if not session_id:
            return
        directory = self.store.session_dir(session_id)
        db = directory / "traffic" / "traffic.dbs"
        if not db.is_file():
            return
        last = self._last_rowid.get(session_id, 0)
        try:
            with sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=5) as connection:
                rows = connection.execute(
                    """
                    SELECT rowid, url, status, method
                    FROM exchanges
                    WHERE rowid > ?
                    ORDER BY rowid
                    LIMIT 200
                    """,
                    (last,),
                ).fetchall()
        except sqlite3.Error:
            return
        if not rows:
            return

        from src import elwand_paths
        from src.machines import store as machine_store, surface

        with self.store.engine_lock:
            elwand_paths.set_session_dir(directory)
            machine_store.load()
            for _rowid, url, status, method in rows:
                try:
                    surface.record_url(
                        str(url or ""),
                        status=status,
                        method=str(method or "GET"),
                        source="proxy",
                    )
                except Exception:
                    pass
            try:
                machine_store.save()
            except Exception:
                pass
        self._last_rowid[session_id] = int(rows[-1][0])
        self.store.invalidate(session_id)
