"""Session store for the Elwand UI.

Manages real Elwand sessions under ``~/.local/share/elwand/sessions`` (or
``ELWAND_HOME`` / ``ELWAND_SESSIONS_DIR``). It mirrors the original session
layout: one directory per session with meta.json, session.json,
workingdirectory/ and the internal databases/credentials folders.

The prototype is read-mostly, but the session manager supports create,
rename, delete, activate and import.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import threading
import uuid
import zipfile
from datetime import datetime
from pathlib import Path

from session_data import SessionData

WORKING_DIR = "workingdirectory"
WORKING_SUBDIRS = ("reports", "lst", "rules", "navigations", "pocs", "cache")
INTERNAL_DIRS = ("databases", "credentials", "handshakes", "logs")
LEGACY_ARTIFACTS = {"evidence": "navigations"}


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _slug(text: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_.-]+", "-", (text or "").strip()).strip("-")[:40]


def _read_json(path: Path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


class SessionStore:
    def __init__(
        self,
        home: str | Path | None = None,
        sessions_dir: str | Path | None = None,
        import_zip: str | Path | None = None,
    ):
        self.home = Path(
            home
            or os.environ.get("ELWAND_HOME")
            or (Path.home() / ".local" / "share" / "elwand")
        )
        self.sessions_root = Path(
            sessions_dir
            or os.environ.get("ELWAND_SESSIONS_DIR")
            or (self.home / "sessions")
        )
        self.active_file = self.home / "active_session"
        self.sessions_root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self.engine_lock = threading.RLock()
        self._cache: dict[str, tuple[tuple[float, ...], SessionData]] = {}

        if import_zip:
            try:
                self.ensure_imported_zip(Path(import_zip))
            except Exception as exc:  # noqa: BLE001 - best effort startup import
                print(f"[session-store] import skipped: {exc}")

        self._ensure_active()

    # ── helpers ─────────────────────────────────────────────────────────
    def session_dir(self, session_id: str) -> Path:
        return self.sessions_root / session_id

    def _meta_path(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "meta.json"

    def read_meta(self, session_id: str) -> dict:
        meta = _read_json(self._meta_path(session_id)) or {}
        meta.setdefault("id", session_id)
        meta.setdefault("name", session_id)
        return meta

    def _write_meta(self, session_id: str, meta: dict) -> dict:
        meta["id"] = session_id
        meta["updated"] = _now()
        _write_json(self._meta_path(session_id), meta)
        return meta

    def _touch(self, session_id: str) -> None:
        meta = self.read_meta(session_id)
        meta["updated"] = _now()
        _write_json(self._meta_path(session_id), meta)

    def active_id(self) -> str | None:
        try:
            value = self.active_file.read_text(encoding="utf-8").strip()
        except OSError:
            return None
        return value or None

    def _ensure_active(self) -> str:
        active = self.active_id()
        if active and self.session_dir(active).is_dir():
            return active
        sessions = self.list_sessions()
        if sessions:
            sid = sessions[0]["id"]
            self.activate(sid)
            return sid
        return self.create(name="default", activate=True)

    def list_sessions(self) -> list[dict]:
        active = self.active_id()
        result = []
        try:
            entries = list(self.sessions_root.iterdir())
        except OSError:
            return result
        for directory in entries:
            if not directory.is_dir():
                continue
            meta = _read_json(directory / "meta.json")
            if meta is None:
                meta = {
                    "id": directory.name,
                    "name": directory.name,
                    "created": "",
                    "updated": "",
                }
            meta.setdefault("id", directory.name)
            meta.setdefault("name", directory.name)
            meta["active"] = directory.name == active
            result.append(meta)
        result.sort(
            key=lambda item: (item.get("updated") or "", item.get("id") or ""),
            reverse=True,
        )
        return result

    def active_meta(self) -> dict:
        sid = self.active_id() or self._ensure_active()
        meta = self.read_meta(sid)
        meta["active"] = True
        return meta

    def _next_name(self) -> str:
        used = set()
        for meta in self.list_sessions():
            name = (meta.get("name") or "").strip().lower()
            if name:
                used.add(name)
        index = 1
        while f"new{index}" in used:
            index += 1
        return f"new{index}"

    def _gen_id(self, name: str) -> str:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        suffix = uuid.uuid4().hex[:4]
        slug = _slug(name)
        return f"{stamp}-{slug}-{suffix}" if slug else f"{stamp}-{suffix}"

    def _ensure_layout(self, directory: Path) -> None:
        working = directory / WORKING_DIR
        working.mkdir(parents=True, exist_ok=True)
        for sub in WORKING_SUBDIRS:
            (working / sub).mkdir(exist_ok=True)
        for sub in INTERNAL_DIRS:
            (directory / sub).mkdir(exist_ok=True)

    def _seed_reports(self, directory: Path) -> None:
        reports = directory / WORKING_DIR / "reports"
        reports.mkdir(parents=True, exist_ok=True)
        for name, content in (
            ("progress.md", "# Progress\n\n"),
            ("findings.md", "# Findings\n\n"),
        ):
            path = reports / name
            if not path.exists():
                try:
                    path.write_text(content, encoding="utf-8")
                except OSError:
                    pass

    def _minimal_session(self) -> dict:
        return {
            "messages": [],
            "mode": "agent",
            "context_injected": False,
            "total_api_tokens": 0,
            "console_segments": [],
            "llm_session_id": "",
            "llm_project_id": None,
            "updated": _now(),
        }

    # ── CRUD ────────────────────────────────────────────────────────────
    def create(
        self,
        name: str | None = None,
        target: str = "",
        notes: str = "",
        activate: bool = True,
    ) -> dict:
        with self._lock:
            name = (name or "").strip() or self._next_name()
            sid = self._gen_id(name)
            directory = self.session_dir(sid)
            directory.mkdir(parents=True, exist_ok=False)
            self._ensure_layout(directory)
            self._seed_reports(directory)
            _write_json(directory / "session.json", self._minimal_session())
            meta = self._write_meta(
                sid,
                {
                    "name": name,
                    "created": _now(),
                    "target": (target or "").strip(),
                    "notes": (notes or "").strip(),
                },
            )
            self._cache.pop(sid, None)
        if activate:
            self.activate(sid)
        meta["active"] = bool(activate)
        return meta

    def rename(self, session_id: str, name: str) -> dict:
        with self._lock:
            meta = self.read_meta(session_id)
            meta["name"] = (name or "").strip() or meta.get("name") or session_id
            meta = self._write_meta(session_id, meta)
            self._cache.pop(session_id, None)
            return meta

    def delete(self, session_id: str) -> None:
        with self._lock:
            if session_id == self.active_id():
                raise ValueError("Cannot delete the active session; switch first.")
            directory = self.session_dir(session_id)
            if not directory.is_dir():
                raise ValueError(f"Session not found: {session_id}")
            shutil.rmtree(directory)
            self._cache.pop(session_id, None)

    def activate(self, session_id: str) -> dict:
        with self._lock:
            directory = self.session_dir(session_id)
            if not directory.is_dir():
                raise ValueError(f"Session not found: {session_id}")
            self._ensure_layout(directory)
            self._seed_reports(directory)
            self.active_file.parent.mkdir(parents=True, exist_ok=True)
            self.active_file.write_text(session_id, encoding="utf-8")
            self._touch(session_id)
            meta = self.read_meta(session_id)
            meta["active"] = True
            return meta

    # ── import ──────────────────────────────────────────────────────────
    def _safe_extract(self, archive: zipfile.ZipFile, directory: Path) -> None:
        base = directory.resolve()
        for info in archive.infolist():
            if info.is_dir():
                continue
            name = info.filename.replace("\\", "/")
            if name.startswith("/") or ".." in name.split("/"):
                continue
            target = (directory / name).resolve()
            if base not in target.parents and target != base:
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                target.write_bytes(archive.read(info))
            except (OSError, KeyError):
                continue

    def import_zip(self, zip_path: str | Path, activate: bool = False) -> dict:
        zip_path = Path(zip_path)
        if not zip_path.is_file():
            raise FileNotFoundError(f"ZIP not found: {zip_path}")
        with zipfile.ZipFile(zip_path) as archive:
            names = archive.namelist()
            session_name = next(
                (name for name in names if name.endswith("session.json")), None
            )
            meta_name = next(
                (name for name in names if name.endswith("meta.json")), None
            )
            if not session_name:
                raise ValueError("session.json not found inside the archive")
            meta = {}
            if meta_name:
                try:
                    meta = json.loads(archive.read(meta_name).decode("utf-8"))
                except (ValueError, UnicodeDecodeError):
                    meta = {}
            sid = str(meta.get("id") or "").strip()
            if not sid:
                sid = self._gen_id(str(meta.get("name") or zip_path.stem))
            if self.session_dir(sid).is_dir():
                existing = self.read_meta(sid)
                existing["active"] = sid == self.active_id()
                return existing
            directory = self.session_dir(sid)
            directory.mkdir(parents=True, exist_ok=False)
            self._ensure_layout(directory)
            self._safe_extract(archive, directory)
            if not (directory / "session.json").is_file():
                _write_json(directory / "session.json", self._minimal_session())
            self._seed_reports(directory)
            meta.setdefault("id", sid)
            meta.setdefault("name", zip_path.stem)
            meta.setdefault("created", _now())
            meta.setdefault("target", "")
            meta.setdefault("notes", "")
            self._write_meta(sid, meta)
            self._cache.pop(sid, None)
        if activate:
            self.activate(sid)
        meta["active"] = bool(activate)
        return meta

    def ensure_imported_zip(self, zip_path: str | Path) -> dict | None:
        zip_path = Path(zip_path)
        if not zip_path.is_file():
            return None
        with zipfile.ZipFile(zip_path) as archive:
            names = archive.namelist()
            meta_name = next(
                (name for name in names if name.endswith("meta.json")), None
            )
            if not meta_name:
                return None
            try:
                meta = json.loads(archive.read(meta_name).decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                return None
        sid = str(meta.get("id") or "").strip()
        if sid and self.session_dir(sid).is_dir():
            return None
        print(f"[session-store] importing {zip_path} …")
        return self.import_zip(zip_path, activate=False)

    @staticmethod
    def _reset_live_machines(kind: str, data: dict) -> None:
        try:
            from src.machines import store as machine_store

            if kind == "machine":
                value = str(
                    data.get("machine") or data.get("ip") or ""
                ).strip()
                if value.lower() == "all":
                    machine_store.clear()
                elif value:
                    machine = None
                    if value.startswith("#") and value[1:].isdigit():
                        machine = machine_store.get_by_id(int(value[1:]))
                    else:
                        machine = machine_store.get(value) or machine_store.get_by_hostname(value)
                    if machine is not None:
                        machine_store.remove(machine.ip)
                    else:
                        machine_store.remove(value)
            elif kind in ("all", "inventory", "dbs"):
                machine_store.clear()
            else:
                return
            machine_store.save()
        except Exception:
            pass

    # ── mutations ───────────────────────────────────────────────────────
    def mutate(self, session_id: str, action: str, kind: str, data: dict) -> dict:
        kind = (kind or "").lower()
        action = (action or "").lower()
        data = data or {}
        if kind == "session":
            if action == "add":
                meta = self.create(
                    name=data.get("name"),
                    target=str(data.get("target") or ""),
                    notes=str(data.get("notes") or ""),
                    activate=True,
                )
                return {
                    "ok": True,
                    "message": f"Session '{meta['name']}' created",
                    "session": meta,
                    "active": self.active_id(),
                    "sessions": self.list_sessions(),
                }
            if action == "delete":
                reference = str(
                    data.get("session") or data.get("id") or data.get("name") or ""
                ).strip()
                if not reference:
                    raise ValueError("Usage: delete session <id|name>")
                target = None
                for meta in self.list_sessions():
                    if meta["id"] == reference or meta["name"].lower() == reference.lower():
                        target = meta
                        break
                if not target:
                    raise ValueError(f"Session not found: {reference}")
                self.delete(target["id"])
                return {
                    "ok": True,
                    "message": f"Session '{target['name']}' deleted",
                    "active": self.active_id(),
                    "sessions": self.list_sessions(),
                }
            raise ValueError(f"Unknown session action: {action}")

        directory = self.session_dir(session_id)
        if not directory.is_dir():
            raise ValueError(f"Session not found: {session_id}")

        if action == "delete":
            if kind in ("social", "group", "connection", "cookie", "cookies"):
                try:
                    from . import social_store
                except ImportError:
                    import social_store
                if kind in ("cookie", "cookies"):
                    try:
                        from . import cookie_store
                    except ImportError:
                        import cookie_store
                    result = cookie_store.delete_cookie(directory, data)
                elif kind == "connection":
                    result = social_store.delete_connection(directory, data)
                elif data.get("all"):
                    result = social_store.delete_objects_by_class(
                        directory, str(data.get("object_class") or "")
                    )
                else:
                    reference = str(
                        data.get("id")
                        or data.get("social")
                        or data.get("name")
                        or ""
                    ).strip()
                    result = social_store.delete_object(directory, reference)
                with self._lock:
                    self._cache.pop(session_id, None)
                return result
            result = self._delete_with_engine(directory, kind, data)
            self._cleanup_registry_after_delete(directory, kind, data)
            if kind in ("machine", "domain"):
                try:
                    try:
                        from .inventory_store import mutate as inventory_mutate
                    except ImportError:
                        from inventory_store import mutate as inventory_mutate
                    inventory_mutate(directory, action, kind, data)
                except Exception:
                    pass
            if kind in ("machine", "all", "inventory", "dbs"):
                self._reset_live_machines(kind, data)
            with self._lock:
                self._cache.pop(session_id, None)
            return result

        try:
            from .inventory_store import mutate as inventory_mutate
        except ImportError:
            from inventory_store import mutate as inventory_mutate
        result = inventory_mutate(directory, action, kind, data)
        with self._lock:
            self._cache.pop(session_id, None)
        return result

    def _cleanup_registry_after_delete(
        self, directory: Path, kind: str, data: dict
    ) -> None:
        try:
            from src import entity_ids

            try:
                entity_ids.migrate_session(directory)
            except Exception:
                pass
            kind = (kind or "").lower()
            value = ""
            for key in (
                "machine", "domain", "name", "people", "user", "credential",
                "password", "hash", "path", "ip", "value",
            ):
                candidate = data.get(key)
                if candidate not in (None, ""):
                    value = str(candidate).strip()
                    break
            entity_ids_found: list[str] = []

            def add_alias(alias: str):
                if not alias:
                    return
                eid = entity_ids.resolve_alias(directory, alias)
                if eid:
                    entity_ids_found.append(eid)

            def add_key(category: str, key: str):
                if not key:
                    return
                eid = entity_ids.get(directory, category, key)
                if eid:
                    entity_ids_found.append(eid)

            if kind == "machine":
                add_key("machine", entity_ids.machine_key(value))
            elif kind == "domain":
                entity_ids.forget_domain_tree(directory, value)
            elif kind in ("people", "person"):
                add_alias(entity_ids.legacy_id("person", value))
                add_alias(entity_ids.legacy_id("person", value.lower()))
            elif kind == "user":
                add_key("user", entity_ids.user_key(value))
                add_alias(entity_ids.legacy_id("user", value))
            elif kind == "credential":
                if value.startswith("#") and value[1:].isdigit():
                    add_key("credential", entity_ids.credential_key(int(value[1:])))
                else:
                    add_alias(entity_ids.legacy_id("credential", value))
            elif kind == "password":
                add_alias(entity_ids.legacy_id("password", value))
            elif kind == "hash":
                if value.startswith("#") and value[1:].isdigit():
                    add_key("hash", entity_ids.hash_key(int(value[1:])))
                else:
                    add_alias(f"db-hash-{value}")
            elif kind in ("dictionary", "rule", "poc", "report", "navigation", "handshake"):
                add_key(kind, entity_ids.file_key(kind, Path(value).name))
                add_key(kind, entity_ids.file_key(kind, value))

            social_store = None
            try:
                try:
                    from . import social_store as _social_store
                except ImportError:
                    import social_store as _social_store
                social_store = _social_store
            except Exception:
                social_store = None
            for entity_id in dict.fromkeys(entity_ids_found):
                if social_store is not None:
                    try:
                        social_store.delete_connections_for_ref(directory, entity_id)
                    except Exception:
                        pass
                info = entity_ids.lookup(directory, entity_id)
                if info:
                    entity_ids.forget(
                        directory,
                        str(info.get("category") or ""),
                        str(info.get("object_key") or ""),
                    )
        except Exception:
            pass

    def _delete_with_engine(self, directory: Path, kind: str, data: dict) -> dict:
        """Run the original ``delete`` command against the session.

        The original GUI owns these rules (``delete all``, ``delete machine
        all``, file kinds, cache, dbs, wifi, providers...). We bind its methods
        through ``DeleteService`` instead of maintaining a second behaviour.
        """
        from src import elwand_paths
        from src.machines import stop_autosave, store as machine_store
        from src.services.delete_service import DeleteService

        with self.engine_lock:
            elwand_paths.set_session_dir(directory)
            machine_store.load()
            args = self._delete_args(kind, data)
            lines = DeleteService().run(args)
            try:
                stop_autosave()
            except Exception:
                pass
        message = "Done."
        for entry in reversed(lines):
            if entry.get("tone") == "ok":
                message = str(entry.get("text") or "")
                break
        if not lines:
            message = f"delete {kind}: no output"
        elif message == "Done.":
            message = str(lines[-1].get("text") or "Done.")
        return {
            "ok": True,
            "message": message,
            "kind": kind,
            "lines": lines,
        }

    @staticmethod
    def _delete_args(kind: str, data: dict) -> list[str]:
        if kind in {"all", "inventory", "dbs", "cache", "wifi"}:
            return [kind]
        value = ""
        for key in (
            kind,
            "name",
            "path",
            "value",
            "machine",
            "domain",
            "user",
            "credential",
            "password",
            "hash",
            "provider",
            "people",
        ):
            candidate = data.get(key)
            if candidate not in (None, ""):
                value = str(candidate)
                break
        if not value:
            return [kind]
        if kind == "people":
            return [kind, *value.split()]
        return [kind, value]

    def invalidate(self, session_id: str | None = None) -> None:
        with self._lock:
            if session_id:
                self._cache.pop(session_id, None)
            else:
                self._cache.clear()

    # ── data access ─────────────────────────────────────────────────────
    @staticmethod
    def _live_machine_signature(
        directory: Path | None = None,
    ) -> tuple[float, float, float]:
        db_mtime = 0.0
        db_size = 0.0
        content_hash = 0.0
        try:
            if directory is None:
                from src.elwand_paths import databases_dir

                path = Path(databases_dir()) / "machines.dbs"
            else:
                path = Path(directory) / "databases" / "machines.dbs"
            stat = path.stat()
            db_mtime = float(stat.st_mtime)
            db_size = float(stat.st_size)
            content_hash = float(
                int.from_bytes(
                    hashlib.blake2b(path.read_bytes(), digest_size=8).digest(),
                    "big",
                )
            )
        except Exception:
            pass
        return (db_mtime, db_size, content_hash)

    def _session_mtime(self, session_id: str) -> tuple[float, ...]:
        directory = self.session_dir(session_id)
        session_file = directory / "session.json"
        meta_file = directory / "meta.json"
        try:
            values: list[float] = [
                session_file.stat().st_mtime if session_file.exists() else 0.0,
                meta_file.stat().st_mtime if meta_file.exists() else 0.0,
            ]
        except OSError:
            values = [0.0, 0.0]
        # External files can be added, removed or edited directly in the
        # session working directory. Include a lightweight signature so the
        # cached SessionData (and therefore the Files view) refreshes without
        # requiring a server restart or a session mutation.
        working = directory / WORKING_DIR
        if working.is_dir():
            count = 0
            total = 0
            newest = 0.0
            for root, _dirs, files in os.walk(working):
                try:
                    newest = max(newest, os.stat(root).st_mtime)
                except OSError:
                    pass
                for name in files:
                    try:
                        stat = os.stat(os.path.join(root, name))
                    except OSError:
                        continue
                    count += 1
                    total += stat.st_size
                    newest = max(newest, stat.st_mtime)
            values.extend([float(count), float(total), newest])
        else:
            values.extend([0.0, 0.0, 0.0])
        databases = directory / "databases"
        if databases.is_dir():
            db_count = 0
            db_total = 0
            db_newest = 0.0
            for path in databases.iterdir():
                if not path.is_file() or path.suffix != ".dbs":
                    continue
                try:
                    stat = path.stat()
                except OSError:
                    continue
                db_count += 1
                db_total += stat.st_size
                db_newest = max(db_newest, stat.st_mtime)
            values.extend([float(db_count), float(db_total), db_newest])
        else:
            values.extend([0.0, 0.0, 0.0])
        values.extend(self._live_machine_signature(directory))
        return tuple(values)

    def data(self, session_id: str | None = None) -> SessionData:
        sid = session_id or self.active_id() or self._ensure_active()
        directory = self.session_dir(sid)
        if not directory.is_dir():
            raise ValueError(f"Session not found: {sid}")
        with self._lock:
            mtime = self._session_mtime(sid)
            cached = self._cache.get(sid)
            if cached and cached[0] == mtime:
                return cached[1]
            data = SessionData(directory)
            self._cache[sid] = (mtime, data)
            return data

    def revision(self, session_id: str | None = None) -> str:
        """Cheap fingerprint of the files that feed a session bundle.

        Traffic and log files are excluded: they change on every request or
        log line but are not part of the UI bundle.
        """
        sid = session_id or self.active_id() or self._ensure_active()
        directory = self.session_dir(sid)
        if not directory.is_dir():
            raise ValueError(f"Session not found: {sid}")
        digest = hashlib.blake2b(digest_size=16)
        for root, dirs, files in os.walk(directory):
            relative = Path(root).relative_to(directory)
            if relative.parts and relative.parts[0] in ("traffic", "logs"):
                dirs[:] = []
                continue
            dirs.sort()
            for name in sorted(files):
                path = Path(root) / name
                try:
                    stat = path.stat()
                except OSError:
                    continue
                rel = (relative / name).as_posix()
                digest.update(rel.encode("utf-8", "replace"))
                digest.update(b"\0")
                digest.update(str(stat.st_mtime_ns).encode("ascii"))
                digest.update(b"\0")
                digest.update(str(stat.st_size).encode("ascii"))
                digest.update(b"\n")
        machine_mtime, machine_size, machine_hash = (
            self._live_machine_signature(directory)
        )
        digest.update(
            f"machines.dbs\0{machine_mtime}\0{machine_size}\0{machine_hash}\n".encode()
        )
        return digest.hexdigest()

    def tombstones(self, session_id: str | None = None) -> list[str]:
        sid = session_id or self.active_id() or self._ensure_active()
        path = self.session_dir(sid) / "tombstones.json"
        data = _read_json(path) or {}
        raw = data.get("ids") if isinstance(data, dict) else []
        if not isinstance(raw, list):
            return []
        return sorted(
            {
                str(value).strip()
                for value in raw
                if str(value).strip()
            }
        )

    def set_tombstone(
        self,
        session_id: str,
        entity_id: str,
        tombstone: bool = True,
    ) -> list[str]:
        sid = str(session_id or "").strip()
        target = str(entity_id or "").strip()
        if not sid or not target:
            raise ValueError("Missing session or entity id.")
        directory = self.session_dir(sid)
        if not directory.is_dir():
            raise ValueError(f"Session not found: {sid}")
        with self._lock:
            ids = set(self.tombstones(sid))
            if tombstone:
                ids.add(target)
            else:
                ids.discard(target)
            _write_json(directory / "tombstones.json", {"ids": sorted(ids)})
            self._cache.pop(sid, None)
            return sorted(ids)

    def summary(self, session_id: str | None = None) -> dict:
        return self.data(session_id).summary()

    def bundle(self, session_id: str | None = None, limit: int | None = None) -> dict:
        return self.data(session_id).bundle(limit)
