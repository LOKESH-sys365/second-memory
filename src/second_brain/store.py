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
    chunk_count INTEGER NOT NULL DEFAULT 0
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
    return conn


def index_all(paths: Paths) -> dict:
    """Rebuild the whole index from the vault. Idempotent and simple —
    correct for a personal vault (Phase 1). Returns stats + skipped files."""
    files = list_vault_files(paths)
    stats: dict = {
        "files": 0,
        "chunks": 0,
        "skipped": [],   # [{path, reason}]
    }
    conn = connect(paths)
    try:
        with conn:
            conn.execute("DELETE FROM chunks_fts")
            conn.execute("DELETE FROM chunks")
            conn.execute("DELETE FROM documents")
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
                cur = conn.execute(
                    "INSERT INTO documents(path, title, sha256, size_bytes, chunk_count)"
                    " VALUES (?, ?, ?, ?, ?)",
                    (rel, title, sha, len(raw), len(chunks)),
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
                        (cur.lastrowid, rel, title, chunk.text),
                    )
                stats["files"] += 1
                stats["chunks"] += len(chunks)
    finally:
        conn.close()
    return stats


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
            "SELECT path, title, sha256, size_bytes, chunk_count FROM documents ORDER BY path"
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
       c.start_line AS start_line, c.end_line AS end_line, c.page AS page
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
                page=r["page"], score=None,
            )
            for r in rows
        ]
    finally:
        conn.close()
