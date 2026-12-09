"""Phase 1 acceptance tests (stdlib unittest, no extra installs).

Run from the project root:
    python -m unittest discover -s tests -v

Proves the Phase 1 promise: save -> index -> search/ask ->
every answer traces back to the EXACT source passage.
"""

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from second_brain.answer import ask          # noqa: E402
from second_brain.config import Paths        # noqa: E402
from second_brain.ingest import chunk_text   # noqa: E402
from second_brain.store import index_all, list_documents, search  # noqa: E402
from second_brain.vault import import_path, save_note             # noqa: E402


class TestChunking(unittest.TestCase):
    def test_chunks_keep_line_numbers_and_text(self):
        text = "\n".join(f"line {i} content" for i in range(1, 101))
        chunks = chunk_text(text, max_chars=200, overlap_chars=40)
        self.assertGreater(len(chunks), 1)
        self.assertEqual(chunks[0].start_line, 1)
        for chunk in chunks:  # verbatim: chunk text really is in the source
            self.assertIn(chunk.text.splitlines()[0], text)
            self.assertGreaterEqual(chunk.end_line, chunk.start_line)

    def test_empty_text_gives_no_chunks(self):
        self.assertEqual(chunk_text("   \n\n"), [])


class TestPhase1EndToEnd(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.paths = Paths.for_root(Path(self.tmp.name))
        self.paths.ensure_dirs()

    def tearDown(self):
        self.tmp.cleanup()

    def test_save_search_ask_with_exact_citation(self):
        note = save_note(
            self.paths, "Budget meeting",
            "The launch budget was approved at 4500 on 12 March 2026.\n"
            "Release ships on 1 May 2026.",
        )
        stats = index_all(self.paths)
        self.assertEqual(stats["files"], 1)
        self.assertGreaterEqual(stats["chunks"], 1)

        hits = search(self.paths, "budget approved 4500", limit=5)
        self.assertTrue(hits, "expected a search hit")
        hit = hits[0]
        self.assertIn("budget", hit.text.lower())
        # EXACT source: the chunk text exists verbatim in the saved file.
        source_text = note.read_text(encoding="utf-8")
        self.assertIn(hit.text.strip(), source_text)
        self.assertTrue(hit.doc_sha256)  # provenance hash present

        answer = ask(self.paths, "When was the budget approved and how much?",
                     use_llm=False)
        self.assertTrue(answer.sources)
        self.assertIn(note.name, answer.text)          # cites the file
        self.assertIn("4500", answer.text)             # cites the words
        self.assertIn("Sources (exact", answer.text)   # source section present
        self.assertIn("sha256:", answer.text)

    def test_unknown_question_says_not_found_not_invented(self):
        save_note(self.paths, "Cooking", "Boil pasta for ten minutes in salted water.")
        index_all(self.paths)
        answer = ask(self.paths, "quantum chromodynamics lattice gauge",
                     use_llm=False)
        self.assertEqual(answer.sources, [])
        self.assertIn("Not found in your vault", answer.text)

    def test_import_folder(self):
        outside = Path(self.tmp.name) / "outside"
        (outside / "sub").mkdir(parents=True)
        (outside / "a.txt").write_text("Alpha fact about bicycles.", encoding="utf-8")
        (outside / "sub" / "b.md").write_text("# Beta\n\nBeta fact about trains.",
                                               encoding="utf-8")
        (outside / "ignore.exe").write_bytes(b"nope")

        created = import_path(self.paths, outside, to="documents")
        self.assertEqual(len(created), 2)
        stats = index_all(self.paths)
        self.assertEqual(stats["files"], 2)
        hits = search(self.paths, "bicycles", limit=5)
        self.assertTrue(hits)
        self.assertIn("documents/a.txt", hits[0].doc_path)
        docs = list_documents(self.paths)
        self.assertEqual(len(docs), 2)
        self.assertTrue(all(len(d["sha256"]) == 64 for d in docs))

    def test_pdf_import_if_library_available(self):
        try:
            import pymupdf
        except ImportError:
            self.skipTest("PyMuPDF not installed (optional: pip install -e \".[pdf]\")")
        pdf = Path(self.tmp.name) / "doc.pdf"
        doc = pymupdf.open()
        page = doc.new_page()
        page.insert_text((72, 72), "The warranty period is 24 months for this device.")
        doc.save(str(pdf))
        doc.close()

        import_path(self.paths, pdf, to="documents")
        index_all(self.paths)
        hits = search(self.paths, "warranty period 24 months", limit=5)
        self.assertTrue(hits)
        self.assertEqual(hits[0].page, 1)  # PDF page provenance


if __name__ == "__main__":
    unittest.main()
