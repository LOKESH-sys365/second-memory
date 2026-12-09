"""Phase 2 acceptance tests: brain graph + JSON API for the web UI.

Run: python -m unittest discover -s tests -v
"""

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from second_brain.cli import main           # noqa: E402
from second_brain.config import Paths       # noqa: E402
from second_brain.graph import build_graph  # noqa: E402
from second_brain.store import index_all    # noqa: E402
from second_brain.vault import save_note    # noqa: E402


class TestGraph(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.paths = Paths.for_root(Path(self.tmp.name))
        self.paths.ensure_dirs()

    def tearDown(self):
        self.tmp.cleanup()

    def _seed(self):
        a = save_note(self.paths, "Alpha Garden",
                      "Garden tomatoes sunlight water weekly care. "
                      "Garden tomatoes sunlight water weekly care. "
                      "Related note: [[Beta Kitchen]].")
        b = save_note(self.paths, "Beta Kitchen",
                      "Kitchen tomatoes sunlight water weekly cooking garden soil sunlight.")
        c = save_note(self.paths, "Gamma Taxes",
                      "Tax forms deduction deadline filing accountant quarterly paperwork.")
        index_all(self.paths)
        return a, b, c

    def test_graph_nodes_explicit_and_shared_edges(self):
        a, b, c = self._seed()
        graph = build_graph(self.paths)
        ids = {n["id"] for n in graph["nodes"]}
        self.assertEqual(len(ids), 3)
        for node in graph["nodes"]:
            self.assertIn(node["kind"], {"notes", "documents", "inbox", "other"})
            self.assertEqual(len(node["sha256"]), 64)

        def edge_between(x, y):
            for e in graph["edges"]:
                if {e["source"], e["target"]} == {x, y}:
                    return e
            return None

        link = edge_between(self.paths.rel(a), self.paths.rel(b))
        self.assertIsNotNone(link, "expected [[wikilink]] edge Alpha<->Beta")
        self.assertEqual(link["kind"], "link")
        # Unrelated doc should not be linked to Alpha at this tiny scale.
        self.assertIsNone(edge_between(self.paths.rel(a), self.paths.rel(c)))
        self.assertEqual(graph["stats"]["docs"], 3)

    def test_shared_edges_pruned_top_k(self):
        # 16 near-identical docs: a full mesh would be 120 edges; top-4
        # pruning (union of per-node top-4 = at most 16*4=64) must keep
        # the graph well below that (UI anti-white-noise rule).
        for i in range(16):
            save_note(self.paths, f"Doc {i}",
                      "shared common vocabulary garden sunlight water weekly tomatoes care soil")
        index_all(self.paths)
        graph = build_graph(self.paths)
        self.assertLess(len(graph["edges"]), 120)
        self.assertLessEqual(len(graph["edges"]), 64)


class TestJsonCli(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        Paths.for_root(self.root).ensure_dirs()

    def tearDown(self):
        self.tmp.cleanup()

    def _run_json(self, argv):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = main(["--root", str(self.root)] + argv)
        self.assertEqual(code, 0)
        return json.loads(buf.getvalue())

    def test_graph_search_ask_json_contract_for_ui(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(main(["--root", str(self.root), "add", "Budget meeting",
                                   "--text", "The launch budget was approved at 4500 on 12 March 2026."]), 0)

        graph = self._run_json(["graph", "--json"])
        self.assertIn("nodes", graph)
        self.assertIn("edges", graph)
        self.assertEqual(graph["stats"]["docs"], 1)

        hits = self._run_json(["search", "--json", "budget approved"])
        self.assertTrue(hits["hits"])
        # Chunk text is verbatim from the source file (whole small note is one chunk).
        self.assertIn("The launch budget was approved at 4500 on 12 March 2026.",
                      hits["hits"][0]["text"])

        ans = self._run_json(["ask", "--json", "--no-llm", "When was the budget approved?"])
        self.assertTrue(ans["sources"])
        self.assertIn("4500", ans["answer"] + ans["sources"][0]["text"])
        self.assertEqual(ans["sources"][0]["path"], "vault/notes/budget-meeting.md")


if __name__ == "__main__":
    unittest.main()
