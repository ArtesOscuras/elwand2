import os
import re
import sqlite3
from datetime import datetime
from src.elwand_paths import databases_dir as _databases_dir


_DB_DIR = None


def _init_db_dir():
    global _DB_DIR
    _DB_DIR = str(_databases_dir())


def _sanitize(domain):
    return re.sub(r"[^a-zA-Z0-9_.-]", "_", domain)


def _get_path(domain):
    _init_db_dir()
    safe = _sanitize(domain)
    return os.path.join(_DB_DIR, f"dom_{safe}.dbs")


def _find_root_for_host(host):
    """Return the root domain DB that lists ``host`` as a subdomain.

    Subdomains share their root's database; only legacy records may still
    have a dedicated per-host DB file.
    """
    _init_db_dir()
    host = str(host or "").strip().lower().rstrip(".")
    if not host or os.path.isfile(_get_path(host)):
        return ""
    try:
        filenames = sorted(
            name for name in os.listdir(_DB_DIR)
            if name.startswith("dom_") and name.endswith(".dbs")
        )
    except OSError:
        return ""
    for filename in filenames:
        path = os.path.join(_DB_DIR, filename)
        try:
            connection = sqlite3.connect(path)
            try:
                tables = {
                    row[0]
                    for row in connection.execute(
                        "SELECT name FROM sqlite_master WHERE type='table'"
                    ).fetchall()
                }
                if "subdomains" not in tables:
                    continue
                row = connection.execute(
                    "SELECT 1 FROM subdomains WHERE lower(subdomain) = ? LIMIT 1",
                    (host,),
                ).fetchone()
                if not row:
                    continue
                if "domain_info" in tables:
                    info = connection.execute(
                        "SELECT domain FROM domain_info LIMIT 1"
                    ).fetchone()
                    if info and info[0]:
                        return str(info[0]).strip().lower().rstrip(".")
                return filename[4:-4].lower()
            finally:
                connection.close()
        except sqlite3.Error:
            continue
    return ""


def _migrate_domain_info(conn):
    try:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(domain_info)").fetchall()]
        if cols and "protocol" not in cols:
            conn.execute("ALTER TABLE domain_info ADD COLUMN protocol TEXT")
        if cols and "parent" not in cols:
            conn.execute("ALTER TABLE domain_info ADD COLUMN parent TEXT")
    except sqlite3.OperationalError:
        pass


def init_or_update(domain, machine_id, machine_ip, source="", protocol=None,
                   parent=None):
    _init_db_dir()
    path = _get_path(domain)
    now = datetime.now().isoformat()
    exists = os.path.isfile(path)
    try:
        with sqlite3.connect(path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS domain_info (
                    domain TEXT,
                    first_seen TEXT,
                    last_seen TEXT,
                    protocol TEXT,
                    parent TEXT
                )
            """)
            _migrate_domain_info(conn)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS domain_machines (
                    machine_id INTEGER,
                    machine_ip TEXT,
                    source TEXT,
                    discovered_at TEXT
                )
            """)
            if not exists:
                conn.execute(
                    "INSERT INTO domain_info (domain, first_seen, last_seen, "
                    "protocol, parent) VALUES (?, ?, ?, ?, ?)",
                    (domain, now, now, protocol, parent),
                )
            else:
                conn.execute(
                    "UPDATE domain_info SET last_seen = ?, "
                    "protocol = COALESCE(?, protocol), "
                    "parent = COALESCE(parent, ?) WHERE domain = ?",
                    (now, protocol, parent, domain),
                )
            existing_machine = conn.execute(
                "SELECT 1 FROM domain_machines WHERE machine_id = ?", (machine_id,)
            ).fetchone()
            if not existing_machine:
                conn.execute(
                    "INSERT INTO domain_machines VALUES (?, ?, ?, ?)",
                    (machine_id, machine_ip, source, now),
                )
    except (PermissionError, OSError, sqlite3.OperationalError):
        pass


def load_domain_info(domain):
    _init_db_dir()
    path = _get_path(domain)
    if not os.path.isfile(path):
        return None
    try:
        with sqlite3.connect(path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS domain_info (
                    domain TEXT,
                    first_seen TEXT,
                    last_seen TEXT,
                    protocol TEXT,
                    parent TEXT
                )
            """)
            _migrate_domain_info(conn)
            row = conn.execute(
                "SELECT domain, first_seen, last_seen, protocol, parent "
                "FROM domain_info"
            ).fetchone()
            if row:
                return {"domain": row[0], "first_seen": row[1],
                        "last_seen": row[2], "protocol": row[3],
                        "parent": row[4]}
    except (sqlite3.DatabaseError, sqlite3.OperationalError):
        pass
    return None


def update_meta(domain, protocol=None, parent=None):
    """Refresh last_seen and optionally protocol/parent (no machine row)."""
    _init_db_dir()
    path = _get_path(domain)
    if not os.path.isfile(path):
        return
    now = datetime.now().isoformat()
    try:
        with sqlite3.connect(path) as conn:
            _migrate_domain_info(conn)
            conn.execute(
                "UPDATE domain_info SET last_seen = ?, "
                "protocol = COALESCE(?, protocol), "
                "parent = COALESCE(parent, ?) WHERE domain = ?",
                (now, protocol, parent, domain))
    except (PermissionError, OSError, sqlite3.OperationalError):
        pass


def load_domain_machines(domain):
    _init_db_dir()
    path = _get_path(domain)
    if not os.path.isfile(path):
        return []
    try:
        with sqlite3.connect(path) as conn:
            rows = conn.execute(
                "SELECT machine_id, machine_ip, source, discovered_at FROM domain_machines ORDER BY discovered_at"
            ).fetchall()
            return [{"machine_id": r[0], "machine_ip": r[1], "source": r[2], "discovered_at": r[3]} for r in rows]
    except (sqlite3.DatabaseError, sqlite3.OperationalError):
        return []


def _migrate_subdomains(conn):
    try:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(subdomains)").fetchall()]
        if cols and "ip" not in cols:
            conn.execute("ALTER TABLE subdomains ADD COLUMN ip TEXT")
        if cols and "last_seen" not in cols:
            conn.execute("ALTER TABLE subdomains ADD COLUMN last_seen TEXT")
    except sqlite3.OperationalError:
        pass


def save_subdomain(domain, subdomain, method="", ip=None):
    _init_db_dir()
    path = _get_path(domain)
    now = datetime.now().isoformat()
    try:
        with sqlite3.connect(path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS subdomains (
                    subdomain TEXT,
                    discovered_at TEXT,
                    method TEXT,
                    ip TEXT,
                    last_seen TEXT
                )
            """)
            _migrate_subdomains(conn)
            existing = conn.execute(
                "SELECT 1 FROM subdomains WHERE subdomain = ?", (subdomain,)
            ).fetchone()
            if not existing:
                conn.execute(
                    "INSERT INTO subdomains (subdomain, discovered_at, method, "
                    "ip, last_seen) VALUES (?, ?, ?, ?, ?)",
                    (subdomain, now, method, ip, now),
                )
            else:
                conn.execute(
                    "UPDATE subdomains SET last_seen = ?, "
                    "method = COALESCE(NULLIF(?, ''), method), "
                    "ip = COALESCE(?, ip) WHERE subdomain = ?",
                    (now, method, ip, subdomain),
                )
    except (PermissionError, OSError, sqlite3.OperationalError):
        pass


def _migrate_directories(conn):
    try:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(directories)").fetchall()]
    except sqlite3.OperationalError:
        return
    if not cols:
        return
    try:
        if "port" not in cols:
            conn.execute("ALTER TABLE directories ADD COLUMN port INTEGER")
        if "scheme" not in cols:
            conn.execute("ALTER TABLE directories ADD COLUMN scheme TEXT")
        if "source" not in cols:
            conn.execute("ALTER TABLE directories ADD COLUMN source TEXT")
        if "subdomain" not in cols:
            conn.execute("ALTER TABLE directories ADD COLUMN subdomain TEXT")
        if "hot" not in cols:
            conn.execute("ALTER TABLE directories ADD COLUMN hot INTEGER DEFAULT 0")
        if "hot_reason" not in cols:
            conn.execute("ALTER TABLE directories ADD COLUMN hot_reason TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass


def save_directory(domain, path, port=None, scheme="", source="", subdomain="", hot=None, hot_reason=None):
    _init_db_dir()
    if not subdomain:
        root = _find_root_for_host(domain)
        if root:
            subdomain = str(domain or "").strip().lower().rstrip(".")
            domain = root
    path_file = _get_path(domain)
    now = datetime.now().isoformat()
    port = int(port) if port else None
    scheme = (scheme or "").lower() or None
    source = str(source or "").strip().lower() or None
    subdomain = str(subdomain or "").strip().lower() or None
    hot_value = None if hot is None else (1 if hot else 0)
    reason_value = None if hot_reason is None else str(hot_reason).strip()
    try:
        with sqlite3.connect(path_file) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS directories (
                    path TEXT,
                    discovered_at TEXT,
                    port INTEGER,
                    scheme TEXT
                )
            """)
            _migrate_directories(conn)
            existing = conn.execute(
                "SELECT 1 FROM directories WHERE path = ? "
                "AND COALESCE(port, -1) = COALESCE(?, -1) "
                "AND COALESCE(scheme, '') = COALESCE(?, '') "
                "AND COALESCE(subdomain, '') = COALESCE(?, '')",
                (path, port, scheme, subdomain),
            ).fetchone()
            if not existing:
                conn.execute(
                    "INSERT INTO directories "
                    "(path, discovered_at, port, scheme, source, subdomain, hot, hot_reason) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        path,
                        now,
                        port,
                        scheme,
                        source,
                        subdomain,
                        hot_value or 0,
                        reason_value or "",
                    ),
                )
            else:
                if source:
                    conn.execute(
                        "UPDATE directories SET source = ? "
                        "WHERE path = ? "
                        "AND COALESCE(port, -1) = COALESCE(?, -1) "
                        "AND COALESCE(scheme, '') = COALESCE(?, '') "
                        "AND COALESCE(subdomain, '') = COALESCE(?, '') "
                        "AND (source IS NULL OR source = '')",
                        (source, path, port, scheme, subdomain),
                    )
                if hot_value is not None:
                    conn.execute(
                        "UPDATE directories SET hot = ? "
                        "WHERE path = ? "
                        "AND COALESCE(port, -1) = COALESCE(?, -1) "
                        "AND COALESCE(scheme, '') = COALESCE(?, '') "
                        "AND COALESCE(subdomain, '') = COALESCE(?, '')",
                        (hot_value, path, port, scheme, subdomain),
                    )
                if reason_value is not None:
                    conn.execute(
                        "UPDATE directories SET hot_reason = ? "
                        "WHERE path = ? "
                        "AND COALESCE(port, -1) = COALESCE(?, -1) "
                        "AND COALESCE(scheme, '') = COALESCE(?, '') "
                        "AND COALESCE(subdomain, '') = COALESCE(?, '')",
                        (reason_value, path, port, scheme, subdomain),
                    )
    except (PermissionError, OSError, sqlite3.OperationalError):
        pass


def set_directory_hot(domain, path, port, scheme, hot):
    _init_db_dir()
    path_file = _get_path(domain)
    subdomain = ""
    if not os.path.isfile(path_file):
        root = _find_root_for_host(domain)
        if not root:
            return False
        subdomain = str(domain or "").strip().lower().rstrip(".")
        path_file = _get_path(root)
    try:
        with sqlite3.connect(path_file) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS directories (
                    path TEXT,
                    discovered_at TEXT,
                    port INTEGER,
                    scheme TEXT
                )
            """)
            _migrate_directories(conn)
            query = (
                "UPDATE directories SET hot = ? WHERE path = ? "
                "AND COALESCE(port, -1) = COALESCE(?, -1) "
                "AND COALESCE(scheme, '') = COALESCE(?, '') "
                "AND lower(COALESCE(subdomain, '')) = ?"
            )
            params = [1 if hot else 0, path, port, scheme or None, subdomain]
            cur = conn.execute(query, tuple(params))
            return cur.rowcount > 0
    except (PermissionError, OSError, sqlite3.OperationalError):
        return False


def set_directory_hot_reason(domain, path, port, scheme, hot_reason):
    _init_db_dir()
    path_file = _get_path(domain)
    subdomain = ""
    if not os.path.isfile(path_file):
        root = _find_root_for_host(domain)
        if not root:
            return False
        subdomain = str(domain or "").strip().lower().rstrip(".")
        path_file = _get_path(root)
    reason = str(hot_reason if hot_reason is not None else "").strip()
    try:
        with sqlite3.connect(path_file) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS directories (
                    path TEXT,
                    discovered_at TEXT,
                    port INTEGER,
                    scheme TEXT
                )
            """)
            _migrate_directories(conn)
            cur = conn.execute(
                "UPDATE directories SET hot_reason = ? WHERE path = ? "
                "AND COALESCE(port, -1) = COALESCE(?, -1) "
                "AND COALESCE(scheme, '') = COALESCE(?, '') "
                "AND lower(COALESCE(subdomain, '')) = ?",
                (reason, path, port, scheme or None, subdomain),
            )
            return cur.rowcount > 0
    except (PermissionError, OSError, sqlite3.OperationalError):
        return False


def load_directories(domain):
    _init_db_dir()
    path = _get_path(domain)
    subdomain = ""
    if not os.path.isfile(path):
        root = _find_root_for_host(domain)
        if not root:
            return []
        subdomain = str(domain or "").strip().lower().rstrip(".")
        path = _get_path(root)
    try:
        with sqlite3.connect(path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS directories (
                    path TEXT,
                    discovered_at TEXT,
                    port INTEGER,
                    scheme TEXT
                )
            """)
            _migrate_directories(conn)
            if subdomain:
                rows = conn.execute(
                    "SELECT path, discovered_at, port, scheme, "
                    "COALESCE(hot, 0), COALESCE(hot_reason, '') "
                    "FROM directories WHERE lower(COALESCE(subdomain, '')) = ? "
                    "ORDER BY discovered_at",
                    (subdomain,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT path, discovered_at, port, scheme, "
                    "COALESCE(hot, 0), COALESCE(hot_reason, '') "
                    "FROM directories ORDER BY discovered_at"
                ).fetchall()
            return [
                (r[0], r[1], r[2], r[3], bool(r[4]), str(r[5] or ""))
                for r in rows
            ]
    except (sqlite3.DatabaseError, sqlite3.OperationalError):
        return []



def _note_port(port):
    return int(port) if port else -1


def _migrate_directory_notes(conn):
    try:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS directory_notes (
                path TEXT,
                port INTEGER,
                scheme TEXT,
                note TEXT,
                updated_at TEXT,
                UNIQUE(path, port, scheme)
            )
        """)
    except sqlite3.OperationalError:
        pass


def set_directory_note(domain, path, port, scheme, note):
    _init_db_dir()
    root = _find_root_for_host(domain)
    if root:
        domain = root
    path_file = _get_path(domain)
    note = (note or "").strip()
    p = _note_port(port)
    sc = (scheme or "").lower()
    now = datetime.now().isoformat()
    try:
        with sqlite3.connect(path_file) as conn:
            _migrate_directory_notes(conn)
            if note:
                conn.execute(
                    "INSERT INTO directory_notes (path, port, scheme, note, updated_at) "
                    "VALUES (?, ?, ?, ?, ?) "
                    "ON CONFLICT(path, port, scheme) DO UPDATE SET "
                    "note = excluded.note, updated_at = excluded.updated_at",
                    (path, p, sc, note, now),
                )
            else:
                conn.execute(
                    "DELETE FROM directory_notes WHERE path = ? AND port = ? AND scheme = ?",
                    (path, p, sc),
                )
    except (PermissionError, OSError, sqlite3.OperationalError):
        pass


def load_directory_notes(domain):
    _init_db_dir()
    root = _find_root_for_host(domain)
    if root:
        domain = root
    path_file = _get_path(domain)
    if not os.path.isfile(path_file):
        return {}
    try:
        with sqlite3.connect(path_file) as conn:
            _migrate_directory_notes(conn)
            rows = conn.execute(
                "SELECT path, port, scheme, note FROM directory_notes"
            ).fetchall()
            return {(r[0], r[1], r[2]): r[3] for r in rows}
    except (sqlite3.DatabaseError, sqlite3.OperationalError):
        return {}


def delete_directory(domain, path, port=None, scheme=""):
    _init_db_dir()
    path_file = _get_path(domain)
    subdomain = ""
    if not os.path.isfile(path_file):
        root = _find_root_for_host(domain)
        if not root:
            return False
        subdomain = str(domain or "").strip().lower().rstrip(".")
        path_file = _get_path(root)
    p = _note_port(port)
    sc = (scheme or "").lower()
    try:
        with sqlite3.connect(path_file) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS directories (
                    path TEXT, discovered_at TEXT, port INTEGER, scheme TEXT
                )
            """)
            _migrate_directories(conn)
            query = (
                "DELETE FROM directories WHERE path = ? "
                "AND COALESCE(port, -1) = COALESCE(?, -1) "
                "AND COALESCE(scheme, '') = COALESCE(?, '')"
            )
            params = [path, port, scheme or None]
            if subdomain:
                query += " AND lower(COALESCE(subdomain, '')) = ?"
                params.append(subdomain)
            cur = conn.execute(query, tuple(params))
            deleted = cur.rowcount > 0
            _migrate_directory_notes(conn)
            conn.execute(
                "DELETE FROM directory_notes WHERE path = ? AND port = ? AND scheme = ?",
                (path, p, sc),
            )
            return deleted
    except (PermissionError, OSError, sqlite3.OperationalError):
        return False

def save_web_service(domain, port, output):
    _init_db_dir()
    path = _get_path(domain)
    now = datetime.now().isoformat()
    try:
        with sqlite3.connect(path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS web_services (
                    port INTEGER,
                    output TEXT,
                    scanned_at TEXT
                )
            """)
            conn.execute("DELETE FROM web_services WHERE port = ?", (port,))
            conn.execute("INSERT INTO web_services VALUES (?, ?, ?)", (port, output, now))
    except (PermissionError, OSError, sqlite3.OperationalError):
        pass


def load_web_services(domain):
    _init_db_dir()
    path = _get_path(domain)
    if not os.path.isfile(path):
        return []
    try:
        with sqlite3.connect(path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS web_services (
                    port INTEGER,
                    output TEXT,
                    scanned_at TEXT
                )
            """)
            rows = conn.execute(
                "SELECT port, output FROM web_services ORDER BY port"
            ).fetchall()
            return [(r[0], r[1]) for r in rows]
    except (sqlite3.DatabaseError, sqlite3.OperationalError):
        return []


def load_subdomains(domain):
    _init_db_dir()
    path = _get_path(domain)
    if not os.path.isfile(path):
        return []
    try:
        with sqlite3.connect(path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS subdomains (
                    subdomain TEXT,
                    discovered_at TEXT,
                    method TEXT,
                    ip TEXT,
                    last_seen TEXT
                )
            """)
            _migrate_subdomains(conn)
            rows = conn.execute(
                "SELECT subdomain, discovered_at, method, ip, last_seen "
                "FROM subdomains ORDER BY discovered_at"
            ).fetchall()
            return [(r[0], r[1], r[2], r[3], r[4]) for r in rows]
    except (sqlite3.DatabaseError, sqlite3.OperationalError):
        return []


def remove_domain_machine(domain, machine_id):
    _init_db_dir()
    path = _get_path(domain)
    try:
        with sqlite3.connect(path) as conn:
            conn.execute(
                "DELETE FROM domain_machines WHERE machine_id = ?",
                (machine_id,),
            )
    except (PermissionError, OSError, sqlite3.OperationalError):
        pass


def exists(domain):
    _init_db_dir()
    if os.path.isfile(_get_path(domain)):
        return True
    return bool(_find_root_for_host(domain))


def delete_domain(domain):
    _init_db_dir()
    path = _get_path(domain)
    try:
        if os.path.isfile(path):
            os.remove(path)
    except (PermissionError, OSError):
        pass


def list_all():
    _init_db_dir()
    result = []
    for fname in os.listdir(_DB_DIR):
        if fname.startswith("dom_") and fname.endswith(".dbs"):
            result.append(fname[4:-4])
    return result


def delete_all():
    _init_db_dir()
    for fname in os.listdir(_DB_DIR):
        if fname.startswith("dom_") and fname.endswith(".dbs"):
            try:
                os.remove(os.path.join(_DB_DIR, fname))
            except (PermissionError, OSError):
                pass
