"""Read the session's recorded HTTP traffic captured by the internal proxy."""

from __future__ import annotations

import base64
import gzip
import json
import sqlite3
import subprocess
import zlib
from pathlib import Path


def _db(session_dir: Path) -> Path:
    return session_dir / "traffic" / "traffic.dbs"


def _connect(path: Path):
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=5)


def list_exchanges(
    session_dir: Path,
    limit: int = 200,
    before: float | None = None,
    host: str = "",
    method: str = "",
    status: str = "",
    query: str = "",
) -> dict:
    path = _db(session_dir)
    if not path.is_file():
        return {"items": [], "total": 0, "next_before": None}
    clauses = []
    params: list[object] = []
    if before is not None:
        clauses.append("ts < ?")
        params.append(before)
    if host:
        clauses.append("host LIKE ?")
        params.append(f"%{host}%")
    if method:
        clauses.append("method = ?")
        params.append(method.upper())
    if status:
        try:
            clauses.append("status = ?")
            params.append(int(status))
        except ValueError:
            pass
    if query:
        clauses.append("(url LIKE ? OR path LIKE ? OR host LIKE ?)")
        needle = f"%{query}%"
        params.extend([needle, needle, needle])
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    try:
        with _connect(path) as connection:
            total = connection.execute(
                f"SELECT COUNT(*) FROM exchanges {where}", params
            ).fetchone()[0]
            rows = connection.execute(
                f"""
                SELECT id, ts, method, scheme, host, port, path, url, status,
                       content_type, req_len, resp_len, duration_ms, error
                FROM exchanges {where}
                ORDER BY ts DESC, id DESC
                LIMIT ?
                """,
                [*params, max(1, min(1000, int(limit)))],
            ).fetchall()
    except sqlite3.Error:
        return {"items": [], "total": 0, "next_before": None}
    items = [
        {
            "id": row[0],
            "ts": row[1],
            "method": row[2],
            "scheme": row[3],
            "host": row[4],
            "port": row[5],
            "path": row[6],
            "url": row[7],
            "status": row[8],
            "content_type": row[9],
            "req_len": row[10],
            "resp_len": row[11],
            "duration_ms": row[12],
            "error": row[13] or "",
        }
        for row in rows
    ]
    return {
        "items": items,
        "total": total,
        "next_before": items[-1]["ts"] if len(items) >= limit else None,
    }


def latest_statuses(session_dir: Path) -> dict:
    """Latest recorded status for every host + path pair."""
    path = _db(session_dir)
    if not path.is_file():
        return {"items": []}
    try:
        with _connect(path) as connection:
            rows = connection.execute(
                """
                SELECT e.host, e.path, e.status, e.resp_len, e.ts
                FROM exchanges e
                JOIN (
                    SELECT host, path, MAX(rowid) AS rid
                    FROM exchanges
                    WHERE status IS NOT NULL
                    GROUP BY host, path
                ) latest ON e.rowid = latest.rid
                ORDER BY e.ts ASC
                """
            ).fetchall()
    except sqlite3.Error:
        return {"items": []}
    return {
        "items": [
            {
                "host": row[0],
                "path": row[1],
                "status": row[2],
                "resp_len": row[3],
                "ts": row[4],
            }
            for row in rows
        ]
    }


def list_endpoint_exchanges(
    session_dir: Path,
    host: str,
    path: str,
    limit: int = 20,
) -> dict:
    """Recent exchanges for a hostname and a directory/endpoint path.

    A directory includes every request below it; a leaf endpoint still only
    matches its exact path (plus query-string variants).
    """
    db = _db(session_dir)
    host = str(host or "").strip()
    endpoint_path = str(path or "/").strip() or "/"
    if not endpoint_path.startswith("/"):
        endpoint_path = f"/{endpoint_path}"
    if not db.is_file() or not host:
        return {"items": [], "total": 0}
    child_prefix = (
        endpoint_path if endpoint_path.endswith('/') else f"{endpoint_path}/"
    )
    clauses = [
        "host = ?",
        "("
        "path = ? "
        "OR substr(path, 1, ?) = ? "
        "OR substr(path, 1, ?) = ?"
        ")",
    ]
    params: list[object] = [
        host,
        endpoint_path,
        len(endpoint_path) + 1,
        f"{endpoint_path}?",
        len(child_prefix),
        child_prefix,
    ]
    where = f"WHERE {' AND '.join(clauses)}"
    try:
        with _connect(db) as connection:
            total = connection.execute(
                f"SELECT COUNT(*) FROM exchanges {where}", params
            ).fetchone()[0]
            rows = connection.execute(
                f"""
                SELECT id, ts, method, scheme, host, port, path, url, status,
                       content_type, req_len, resp_len, duration_ms, error
                FROM exchanges {where}
                ORDER BY ts DESC, id DESC
                LIMIT ?
                """,
                [*params, max(1, min(100, int(limit)))],
            ).fetchall()
    except sqlite3.Error:
        return {"items": [], "total": 0}
    items = [
        {
            "id": row[0],
            "ts": row[1],
            "method": row[2],
            "scheme": row[3],
            "host": row[4],
            "port": row[5],
            "path": row[6],
            "url": row[7],
            "status": row[8],
            "content_type": row[9],
            "req_len": row[10],
            "resp_len": row[11],
            "duration_ms": row[12],
            "error": row[13] or "",
        }
        for row in rows
    ]
    return {"items": items, "total": total}


def _encoding(headers: list) -> str:
    for item in headers or []:
        if isinstance(item, (list, tuple)) and len(item) >= 2:
            if str(item[0]).lower() == "content-encoding":
                return str(item[1]).lower()
    return ""


def _decompress(data: bytes, encoding: str) -> bytes:
    encoding = encoding.lower()
    try:
        if "gzip" in encoding:
            return gzip.decompress(data)
        if "deflate" in encoding:
            try:
                return zlib.decompress(data)
            except zlib.error:
                return zlib.decompress(data, -zlib.MAX_WBITS)
        if "br" in encoding:
            try:
                import brotli  # type: ignore
            except ImportError:
                proxy_python = (
                    Path(__file__).resolve().parent.parent
                    / ".venv-proxy"
                    / "bin"
                    / "python"
                )
                if not proxy_python.is_file():
                    return data
                result = subprocess.run(
                    [
                        str(proxy_python),
                        "-c",
                        (
                            "import sys,brotli;"
                            "sys.stdout.buffer.write("
                            "brotli.decompress(sys.stdin.buffer.read()))"
                        ),
                    ],
                    input=data,
                    capture_output=True,
                    timeout=10,
                )
                return result.stdout if result.returncode == 0 else data
            else:
                return brotli.decompress(data)
        if "zstd" in encoding:
            result = subprocess.run(
                ["zstd", "-d", "-c"],
                input=data,
                capture_output=True,
                timeout=10,
            )
            return result.stdout if result.returncode == 0 else data
    except Exception:
        return data
    return data


def _read_body(
    inline: bytes | None,
    blob_ref: str | None,
    session_dir: Path,
    headers: list | None = None,
) -> dict:
    if blob_ref:
        _, _, digest = str(blob_ref).partition(":")
        path = session_dir / "traffic" / "blobs" / digest
        try:
            data = path.read_bytes()
        except OSError:
            data = b""
        length = len(data)
    else:
        data = bytes(inline or b"")
        length = len(data)
    decoded = _decompress(data, _encoding(headers or []))
    if decoded != data:
        data = decoded
        length = len(data)
    try:
        text = data.decode("utf-8")
        return {"text": text, "base64": False, "bytes": length}
    except UnicodeDecodeError:
        return {
            "base64": True,
            "text": base64.b64encode(data).decode("ascii"),
            "bytes": length,
        }


def get_exchange(session_dir: Path, exchange_id: str) -> dict | None:
    path = _db(session_dir)
    if not path.is_file():
        return None
    try:
        with _connect(path) as connection:
            row = connection.execute(
                """
                SELECT id, session_id, ts, method, scheme, host, port, path, url,
                       status, content_type, req_headers, req_body, req_blob,
                       req_len, resp_headers, resp_body, resp_blob, resp_len,
                       duration_ms, error
                FROM exchanges WHERE id = ?
                """,
                (exchange_id,),
            ).fetchone()
    except sqlite3.Error:
        return None
    if row is None:
        return None
    try:
        req_headers = json.loads(row[11] or "[]")
    except ValueError:
        req_headers = []
    try:
        resp_headers = json.loads(row[15] or "[]")
    except ValueError:
        resp_headers = []
    return {
        "id": row[0],
        "session_id": row[1],
        "ts": row[2],
        "method": row[3],
        "scheme": row[4],
        "host": row[5],
        "port": row[6],
        "path": row[7],
        "url": row[8],
        "status": row[9],
        "content_type": row[10],
        "req_headers": req_headers,
        "req_body": _read_body(row[12], row[13], session_dir, req_headers),
        "req_len": row[14],
        "resp_headers": resp_headers,
        "resp_body": _read_body(row[16], row[17], session_dir, resp_headers),
        "resp_len": row[18],
        "duration_ms": row[19],
        "error": row[20] or "",
    }
