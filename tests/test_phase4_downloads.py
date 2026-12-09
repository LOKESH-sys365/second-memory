"""Phase 4 acceptance tests: Downloads filtering, watcher, missing flow.

Run: python -m unittest discover -s tests -v
"""

import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from second_brain.config import Paths                       # noqa: E402
from second_brain.downloads import scan_downloads, skip_reason  # noqa: E402
from second_brain.graph import build_graph                  # noqa: E402
from second_brain.store import (                            # noqa: E402
    connect,
    index_all,
    index_external_file,
    list_documents,
    mark_missing,
    pending_missing,
    remove_document,
    search,
    set_document_status,
)
from second_brain.vault import save_note                    # noqa: E402


class TestFiltering(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.paths = Paths.for_root(self.root)
        self.paths.ensure_dirs()
        self.folder = self.root / "Downloads"
        self.folder.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def test_skip_reason_filters_junk(self):
        (self.folder / "setup.exe").write_bytes(b"x" * 10)
        (self.folder / "pack.zip").write_bytes(b"x" * 10)
        (self.folder / ".hidden.txt").write_text("secret")
        (self.folder / "empty.txt").write_text("")
        (self.folder / "big.pdf").write_bytes(b"x" * 100)
        (self.folder / "notes.txt").write_text("real notes about gardens")

        self.assertIsNotNone(skip_reason(self.folder / "setup.exe"))
        self.assertIn("not a document", skip_reason(self.folder / "setup.exe"))
        self.assertIn("not a document", skip_reason(self.folder / "pack.zip"))
        self.assertEqual(skip_reason(self.folder / ".hidden.txt"), "hidden/temp file")
        self.assertEqual(skip_reason(self.folder / "empty.txt"), "empty file")
        self.assertIsNone(skip_reason(self.folder / "notes.txt"))
        # Partial browser downloads are never documents.
        chrome_partial = self.folder / "report.pdf.crdownload"
        chrome_partial.write_bytes(b"x")
        self.assertIsNotNone(skip_reason(chrome_partial))

    def test_scan_indexes_documents_only(self):
        (self.folder / "notes.txt").write_text("gardening notes tomatoes sunlight")
        (self.folder / "installer.exe").write_bytes(b"MZ" * 100)
        (self.folder / "archive.zip").write_bytes(b"PK" * 100)
        (self.folder / "photo.jpg").write_bytes(b"\xff\xd8" * 100)

        report = scan_downloads(self.paths, self.folder)
        self.assertEqual(len(report["indexed"]), 1, report)
        self.assertTrue(report["indexed"][0].endswith("notes.txt"))
        self.assertEqual(len(report["skipped"]), 3)
        reasons = {s["reason"] for s in report["skipped"]}
        self.assertTrue(all(r.startswith("not a document") for r in reasons))

        # Second scan: unchanged (hash shortcut), still complete.
        (self.folder / "notes.txt").write_text("gardening notes tomatoes sunlight")
        report2 = scan_downloads(self.paths, self.folder)
        self.assertEqual(len(report2["unchanged"]), 1)

        hits = search(self.paths, "tomatoes sunlight", limit=5)
        self.assertTrue(hits)
        self.assertEqual(hits[0].status, "present")


class TestMissingFlow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.paths = Paths.for_root(self.root)
        self.paths.ensure_dirs()
        self.folder = self.root / "Downloads"
        self.folder.mkdir()
        self.doc = self.folder / "notes.txt"
        self.doc.write_text("archived wisdom about orchards and rainfall")

    def tearDown(self):
        self.tmp.cleanup()

    def test_mark_missing_archive_remove(self):
        result = index_external_file(self.paths, self.doc)
        self.assertEqual(result["status"], "indexed")
        stored = result["path"]

        self.assertTrue(mark_missing(self.paths, self.doc))
        pending = pending_missing(self.paths)
        self.assertEqual(len(pending), 1)
        self.assertEqual(pending[0]["status"], "missing")

        # Notes remain searchable while missing (nothing auto-deleted).
        hits = search(self.paths, "orchards rainfall", limit=5)
        self.assertTrue(hits)
        self.assertEqual(hits[0].status, "missing")

        # User decision: keep archived.
        self.assertTrue(set_document_status(self.paths, stored, "archived"))
        self.assertEqual(pending_missing(self.paths), [])
        docs = {d["path"]: d["status"] for d in list_documents(self.paths)}
        self.assertEqual(docs[stored], "archived")

        # File reappears -> scanning restores 'present'.
        again = index_external_file(self.paths, self.doc)
        self.assertEqual(again["status"], "unchanged")
        docs = {d["path"]: d["status"] for d in list_documents(self.paths)}
        self.assertEqual(docs[stored], "present")

        # User decision: remove entirely.
        self.assertTrue(remove_document(self.paths, stored))
        self.assertEqual(list_documents(self.paths), [])
        self.assertEqual(search(self.paths, "orchards rainfall", limit=5), [])

    def test_external_doc_survives_vault_reindex(self):
        index_external_file(self.paths, self.doc)
        save_note(self.paths, "Vault Note", "vault only content about kitchens")
        index_all(self.paths)  # vault rebuild must not wipe Downloads docs
        paths = {d["path"] for d in list_documents(self.paths)}
        self.assertEqual(len(paths), 2)
        self.assertTrue(any(p.endswith("notes.txt") for p in paths))

        graph = build_graph(self.paths)
        kinds = {n["id"]: n["kind"] for n in graph["nodes"]}
        ext = [n for n in graph["nodes"] if n["id"].endswith("notes.txt")][0]
        self.assertEqual(ext["kind"], "downloads")
        self.assertEqual(ext["status"], "present")
        self.assertEqual(kinds[ext["id"]], "downloads")


class TestWatcherHandler(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.paths = Paths.for_root(self.root)
        self.paths.ensure_dirs()
        self.folder = self.root / "Downloads"
        self.folder.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def test_on_deleted_marks_missing_never_deletes(self):
        from second_brain.watcher import DownloadsHandler

        doc = self.folder / "notes.txt"
        doc.write_text("watcher test content about lighthouses")
        index_external_file(self.paths, doc)

        handler = DownloadsHandler(self.paths, self.folder)
        event = SimpleNamespace(src_path=str(doc), is_directory=False)
        handler.on_deleted(event)

        pending = pending_missing(self.paths)
        self.assertEqual(len(pending), 1)
        self.assertTrue(pending[0]["path"].endswith("notes.txt"))
        # Still in the brain until the user decides.
        self.assertTrue(search(self.paths, "lighthouses", limit=5))

    def test_on_deleted_ignores_non_documents(self):
        from second_brain.watcher import DownloadsHandler

        handler = DownloadsHandler(self.paths, self.folder)
        event = SimpleNamespace(
            src_path=str(self.folder / "setup.exe"), is_directory=False
        )
        handler.on_deleted(event)  # must not raise / create pending items
        self.assertEqual(pending_missing(self.paths), [])


class TestStatusMigration(unittest.TestCase):
    def test_old_database_gains_status_column(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        paths = Paths.for_root(Path(tmp.name))
        paths.data.mkdir(parents=True, exist_ok=True)
        # Simulate a Phase 1/2 era database (no status column).
        conn = sqlite3.connect(paths.db)
        conn.execute(
            "CREATE TABLE documents (id INTEGER PRIMARY KEY, path TEXT UNIQUE,"
            " title TEXT, sha256 TEXT, size_bytes INTEGER, chunk_count INTEGER)"
        )
        conn.execute(
            "INSERT INTO documents(path,title,sha256,size_bytes,chunk_count)"
            " VALUES ('vault/notes/a.md','A','x',1,1)"
        )
        conn.commit()
        conn.close()

        conn = connect(paths)  # migration runs here
        cols = [r[1] for r in conn.execute("PRAGMA table_info(documents)")]
        conn.close()
        self.assertIn("status", cols)
        self.assertEqual(list_documents(paths)[0]["status"], "present")


if __name__ == "__main__":
    unittest.main()
