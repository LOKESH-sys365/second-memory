"""The searchable index: SQLite + FTS5 (built into Python, zero installs).

Schema keeps provenance next to every chunk so a search hit can be
turned into an exact citation:

    documents(id, path, title, sha256, size_bytes, chunk_count)
    chunks(id, doc_id, chunk_index, text, start_char, end_char,
           start_line, end_line, page)
    chunks_fts(chunk_id, path, title, text)   -- FTS5 full-text index
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
from dataclasses import dataclass
from pathlib import Path

from .config import Paths
from .ingest import chunk_file
from .vault import list_vault_files

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY,
    path TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'present'
);
CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY,
    doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    text TEXT NOT NULL,
    start_char INTEGER NOT NULL,
    end_char INTEGER NOT NULL,
    start_line INTEGER NOT NULL,
    end_line INTEGER NOT NULL,
    page INTEGER
);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
    chunk_id UNINDEXED, path, title, text
);
"""


@dataclass
class SearchHit:
    chunk_id: int
    doc_path: str          # relative to project root, e.g. vault/notes/plan.md
    title: str
    doc_sha256: str
    chunk_index: int
    text: str              # verbatim excerpt
    start_line: int
    end_line: int
    page: int | None
    score: float | None = None
    status: str = "present"  # present | missing | archived (source file state)


def _title_for(path: Path, text: str) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("# "):
            return stripped[2:].strip()
        if stripped:
            break
    return path.stem


def connect(paths: Paths) -> sqlite3.Connection:
    paths.data.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(paths.db)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    # Migration for Phase 1/2 databases created before the status column.
    cols = [r[1] for r in conn.execute("PRAGMA table_info(documents)").fetchall()]
    if "status" not in cols:
        conn.execute(
            "ALTER TABLE documents ADD COLUMN status TEXT NOT NULL DEFAULT 'present'"
        )
        conn.commit()
    return conn


def _store_document(conn, path_str, title, sha, size_bytes, chunks) -> int:
    cur = conn.execute(
        "INSERT INTO documents(path, title, sha256, size_bytes, chunk_count, status)"
        " VALUES (?, ?, ?, ?, ?, 'present')",
        (path_str, title, sha, size_bytes, len(chunks)),
    )
    doc_id = cur.lastrowid
    for chunk in chunks:
        cur = conn.execute(
            "INSERT INTO chunks(doc_id, chunk_index, text, start_char,"
            " end_char, start_line, end_line, page)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                doc_id, chunk.index, chunk.text, chunk.start_char,
                chunk.end_char, chunk.start_line, chunk.end_line, chunk.page,
            ),
        )
        conn.execute(
            "INSERT INTO chunks_fts(chunk_id, path, title, text)"
            " VALUES (?, ?, ?, ?)",
            (cur.lastrowid, path_str, title, chunk.text),
        )
    return doc_id


def _delete_document_rows(conn, doc_id: int) -> None:
    conn.execute(
        "DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE doc_id=?)",
        (doc_id,),
    )
    conn.execute("DELETE FROM chunks WHERE doc_id=?", (doc_id,))
    conn.execute("DELETE FROM documents WHERE id=?", (doc_id,))


def index_all(paths: Paths) -> dict:
    """Rebuild the VAULT index. Idempotent and simple — correct for a
    personal vault (Phase 1). External-folder documents (Phase 4,
    e.g. Downloads, stored by absolute path) are preserved.
    Returns stats + skipped files."""
    files = list_vault_files(paths)
    stats: dict = {
        "files": 0,
        "chunks": 0,
        "skipped": [],   # [{path, reason}]
    }
    conn = connect(paths)
    try:
        with conn:
            # Only vault-sourced rows (path starts 'vault/') are rebuilt.
            conn.execute(
                "DELETE FROM chunks_fts WHERE chunk_id IN"
                " (SELECT c.id FROM chunks c JOIN documents d ON d.id=c.doc_id"
                " WHERE d.path LIKE 'vault/%')"
            )
            conn.execute(
                "DELETE FROM chunks WHERE doc_id IN"
                " (SELECT id FROM documents WHERE path LIKE 'vault/%')"
            )
            conn.execute("DELETE FROM documents WHERE path LIKE 'vault/%'")
            for file in files:
                rel = paths.rel(file)
                try:
                    raw = file.read_bytes()
                    chunks, text = chunk_file(file)
                except Exception as exc:  # keep indexing the rest
                    stats["skipped"].append({"path": rel, "reason": str(exc)})
                    continue
                sha = hashlib.sha256(raw).hexdigest()
                title = _title_for(file, text)
                _store_document(conn, rel, title, sha, len(raw), chunks)
                stats["files"] += 1
                stats["chunks"] += len(chunks)
    finally:
        conn.close()
    return stats


def _norm_path(path) -> str:
    return Path(path).expanduser().resolve().as_posix()


def index_external_file(paths: Paths, file) -> dict:
    """Index one file outside the vault, in place (Downloads, Phase 4).

    Stored by absolute path so citations point at the real file.
    Unchanged files (same SHA-256) are skipped cheaply. Returns
    {path, status: indexed|unchanged|error, chunks?, reason?}.
    """
    file = Path(file)
    stored = file.resolve().as_posix()
    try:
        raw = file.read_bytes()
    except OSError as exc:
        return {"path": stored, "status": "error", "reason": str(exc)}
    sha = hashlib.sha256(raw).hexdigest()

    conn = connect(paths)
    try:
        existing = conn.execute(
            "SELECT id, sha256, status FROM documents WHERE path=?", (stored,)
        ).fetchone()
        if existing and existing["sha256"] == sha:
            if existing["status"] != "present":
                with conn:
                    conn.execute(
                        "UPDATE documents SET status='present' WHERE id=?",
                        (existing["id"],),
                    )
            return {"path": stored, "status": "unchanged", "chunks": 0}
        try:
            chunks, text = chunk_file(file)
        except Exception as exc:
            return {"path": stored, "status": "error", "reason": str(exc)}
        title = _title_for(file, text)
        with conn:
            if existing:
                doc_id = existing["id"]
                conn.execute(
                    "DELETE FROM chunks_fts WHERE chunk_id IN"
                    " (SELECT id FROM chunks WHERE doc_id=?)",
                    (doc_id,),
                )
                conn.execute("DELETE FROM chunks WHERE doc_id=?", (doc_id,))
                conn.execute(
                    "UPDATE documents SET title=?, sha256=?, size_bytes=?,"
                    " chunk_count=?, status='present' WHERE id=?",
                    (title, sha, len(raw), len(chunks), doc_id),
                )
                path_str = stored
                for chunk in chunks:
                    cur = conn.execute(
                        "INSERT INTO chunks(doc_id, chunk_index, text, start_char,"
                        " end_char, start_line, end_line, page)"
                        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (
                            doc_id, chunk.index, chunk.text, chunk.start_char,
                            chunk.end_char, chunk.start_line, chunk.end_line, chunk.page,
                        ),
                    )
                    conn.execute(
                        "INSERT INTO chunks_fts(chunk_id, path, title, text)"
                        " VALUES (?, ?, ?, ?)",
                        (cur.lastrowid, path_str, title, chunk.text),
                    )
            else:
                _store_document(conn, stored, title, sha, len(raw), chunks)
        return {"path": stored, "status": "indexed", "chunks": len(chunks)}
    finally:
        conn.close()


def mark_missing(paths: Paths, path) -> bool:
    """Mark a document's source file as missing (watcher on_deleted).
    The saved notes stay in the brain until the user decides."""
    stored = _norm_path(path)
    conn = connect(paths)
    try:
        with conn:
            cur = conn.execute(
                "UPDATE documents SET status='missing' WHERE path=?", (stored,)
            )
            if cur.rowcount:
                return True
            # Fallback: case-insensitive path match (Windows drive casing).
            row = conn.execute(
                "SELECT id FROM documents WHERE lower(path)=lower(?)", (stored,)
            ).fetchone()
            if row:
                conn.execute(
                    "UPDATE documents SET status='missing' WHERE id=?", (row["id"],)
                )
                return True
        return False
    finally:
        conn.close()


def set_document_status(paths: Paths, path, status: str) -> bool:
    if status not in {"present", "missing", "archived"}:
        raise ValueError(f"Invalid status {status!r}")
    stored = _norm_path(path)
    conn = connect(paths)
    try:
        with conn:
            cur = conn.execute(
                "UPDATE documents SET status=? WHERE path=?", (status, stored)
            )
            if cur.rowcount:
                return True
            row = conn.execute(
                "SELECT id FROM documents WHERE lower(path)=lower(?)", (stored,)
            ).fetchone()
            if row:
                conn.execute(
                    "UPDATE documents SET status=? WHERE id=?", (status, row["id"])
                )
                return True
        return False
    finally:
        conn.close()


def remove_document(paths: Paths, path) -> bool:
    """Remove a document and all its saved notes from the brain."""
    stored = _norm_path(path)
    conn = connect(paths)
    try:
        row = conn.execute(
            "SELECT id FROM documents WHERE path=?", (stored,)
        ).fetchone()
        if not row:
            row = conn.execute(
                "SELECT id FROM documents WHERE lower(path)=lower(?)", (stored,)
            ).fetchone()
        if not row:
            return False
        with conn:
            _delete_document_rows(conn, row["id"])
        return True
    finally:
        conn.close()


def pending_missing(paths: Paths) -> list[dict]:
    """Documents whose source file vanished and await the user's decision."""
    conn = connect(paths)
    try:
        rows = conn.execute(
            "SELECT path, title, sha256, size_bytes, chunk_count, status"
            " FROM documents WHERE status='missing' ORDER BY path"
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def indexed_counts(paths: Paths) -> tuple[int, int]:
    if not paths.db.exists():
        return 0, 0
    conn = connect(paths)
    try:
        docs = conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
        chunks = conn.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]
        return int(docs), int(chunks)
    finally:
        conn.close()


def list_documents(paths: Paths) -> list[dict]:
    if not paths.db.exists():
        return []
    conn = connect(paths)
    try:
        rows = conn.execute(
            "SELECT path, title, sha256, size_bytes, chunk_count, status"
            " FROM documents ORDER BY path"
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


STOPWORDS = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "am",
    "what", "when", "where", "who", "whom", "why", "how", "which",
    "did", "does", "do", "of", "in", "on", "at", "to", "for", "and",
    "or", "my", "me", "i", "you", "your", "it", "its", "this", "that",
}


def _query_terms(query: str) -> list[str]:
    terms = [t for t in re.findall(r"[\w'-]+", query.lower()) if t.strip("'")]
    meaningful = [t for t in terms if t not in STOPWORDS]
    return meaningful or terms


def _fts_query(query: str) -> str:
    return " OR ".join(f'"{t}"' for t in _query_terms(query))


_SELECT_HIT = """
SELECT c.id AS chunk_id, d.path AS doc_path, d.title AS title,
       d.sha256 AS doc_sha256, c.chunk_index AS chunk_index, c.text AS text,
       c.start_line AS start_line, c.end_line AS end_line, c.page AS page,
       d.status AS doc_status
FROM chunks_fts
JOIN chunks c ON c.id = chunks_fts.chunk_id
JOIN documents d ON d.id = c.doc_id
"""


def search(paths: Paths, query: str, limit: int = 5) -> list[SearchHit]:
    """BM25 keyword search (FTS5), with a simple LIKE fallback."""
    fts_query = _fts_query(query)
    if not fts_query or not paths.db.exists():
        return []
    conn = connect(paths)
    try:
        rows = conn.execute(
            _SELECT_HIT
            + " WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts) LIMIT ?",
            (fts_query, limit),
        ).fetchall()
        if not rows:
            # Fallback: any term as substring (catches partial words).
            terms = _query_terms(query)
            for term in terms:
                rows = conn.execute(
                    _SELECT_HIT + " WHERE c.text LIKE ? LIMIT ?",
                    (f"%{term}%", limit),
                ).fetchall()
                if rows:
                    break
        return [
            SearchHit(
                chunk_id=r["chunk_id"], doc_path=r["doc_path"], title=r["title"],
                doc_sha256=r["doc_sha256"], chunk_index=r["chunk_index"],
                text=r["text"], start_line=r["start_line"], end_line=r["end_line"],
                page=r["page"], score=None, status=r["doc_status"] or "present",
            )
            for r in rows
        ]
    finally:
        conn.close()
