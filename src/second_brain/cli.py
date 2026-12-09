"""Command line: add / import / index / search / ask / list / status."""

from __future__ import annotations

import argparse
import json
import sys

from . import __version__
from .answer import ask, format_citation
from .config import get_paths
from .graph import build_graph
from .store import index_all, indexed_counts, list_documents, search
from .vault import VAULT_SUBDIRS, import_path, list_vault_files, save_note


def _hit_dict(hit) -> dict:
    return {
        "path": hit.doc_path, "title": hit.title, "sha256": hit.doc_sha256,
        "chunkIndex": hit.chunk_index, "text": hit.text,
        "startLine": hit.start_line, "endLine": hit.end_line, "page": hit.page,
    }


def _emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False))


def _ensure_indexed(paths, auto_index: bool = True) -> None:
    docs, chunks = indexed_counts(paths)
    if (docs == 0 or chunks == 0) and auto_index:
        stats = index_all(paths)
        print(f"(auto-indexed: {stats['files']} file(s), {stats['chunks']} chunk(s))",
              file=sys.stderr)


def _print_stats(stats: dict) -> None:
    print(f"Indexed {stats['files']} file(s), {stats['chunks']} chunk(s).")
    for skipped in stats["skipped"]:
        print(f"  skipped: {skipped['path']} — {skipped['reason']}")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="second-brain",
        description="Second Brain (Phase 1): save notes/documents, search them, "
                    "ask questions answered only from exact sources.",
    )
    p.add_argument("--root", default=None,
                   help="Project folder (default: current folder / auto-detected)")
    p.add_argument("--version", action="version", version=f"second-brain {__version__} (phase 2)")
    sub = p.add_subparsers(dest="command", required=True)

    a = sub.add_parser("add", help="Save a note into vault/notes/")
    a.add_argument("title", help='Note title, e.g. "Project plan"')
    a.add_argument("--text", required=True, help="Note body text")
    a.add_argument("--json", action="store_true", help="Machine-readable output (Phase 2 web UI)")

    i = sub.add_parser("import", help="Import a file or folder (.md/.txt/.pdf) into the vault")
    i.add_argument("path", help="File or folder to import")
    i.add_argument("--to", default="documents", choices=list(VAULT_SUBDIRS),
                   help="Vault subfolder (default: documents)")
    i.add_argument("--json", action="store_true", help="Machine-readable output (Phase 2 web UI)")

    idx = sub.add_parser("index", help="Rebuild the searchable index from the vault")
    idx.add_argument("--json", action="store_true", help="Machine-readable output (Phase 2 web UI)")

    s = sub.add_parser("search", help="Keyword-search your vault (exact passages back)")
    s.add_argument("query")
    s.add_argument("--limit", type=int, default=5)
    s.add_argument("--json", action="store_true", help="Machine-readable output (Phase 2 web UI)")

    q = sub.add_parser("ask", help="Ask a question; answer cites exact sources")
    q.add_argument("question")
    q.add_argument("--limit", type=int, default=6)
    q.add_argument("--no-llm", action="store_true",
                   help="Skip local AI; return exact retrieved passages only")
    q.add_argument("--model", default=None, help="Ollama model (default: llama3.2:3b)")
    q.add_argument("--json", action="store_true", help="Machine-readable output (Phase 2 web UI)")

    lst = sub.add_parser("list", help="List indexed documents with their hashes")
    lst.add_argument("--json", action="store_true", help="Machine-readable output (Phase 2 web UI)")

    st = sub.add_parser("status", help="Show vault + index status")
    st.add_argument("--json", action="store_true", help="Machine-readable output (Phase 2 web UI)")

    g = sub.add_parser("graph", help="Brain graph JSON: documents as nodes, links as edges")
    g.add_argument("--json", action="store_true", help="Machine-readable output (Phase 2 web UI)")
    return p


def main(argv: list[str] | None = None) -> int:
    # Windows consoles often default to cp1252; force UTF-8 so —/… render.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
        except Exception:
            pass
    args = build_parser().parse_args(argv)
    paths = get_paths(args.root)

    as_json = getattr(args, "json", False)

    if args.command == "add":
        dest = save_note(paths, args.title, args.text)
        stats = index_all(paths)
        if as_json:
            _emit({"saved": paths.rel(dest), "stats": stats})
        else:
            print(f"Saved: {paths.rel(dest)}")
            _print_stats(stats)
        return 0

    if args.command == "import":
        created = import_path(paths, args.path, to=args.to)
        stats = index_all(paths)
        if as_json:
            _emit({"imported": [paths.rel(f) for f in created], "stats": stats})
            return 0
        for f in created:
            print(f"Imported: {paths.rel(f)}")
        if not created:
            print("Nothing imported (no supported .md/.txt/.pdf files found).")
            return 1
        _print_stats(stats)
        return 0

    if args.command == "index":
        stats = index_all(paths)
        if as_json:
            _emit({"stats": stats})
        else:
            _print_stats(stats)
        return 0

    if args.command == "search":
        _ensure_indexed(paths)
        hits = search(paths, args.query, limit=args.limit)
        if as_json:
            _emit({"query": args.query, "hits": [_hit_dict(h) for h in hits]})
            return 0
        if not hits:
            print(f'No matches for "{args.query}".')
            return 1
        for n, hit in enumerate(hits, start=1):
            print(format_citation(hit, n))
            print()
        return 0

    if args.command == "ask":
        _ensure_indexed(paths)
        answer = ask(paths, args.question, use_llm=not args.no_llm,
                     limit=args.limit, model=args.model)
        if as_json:
            # Split the LLM prose from the code-built Sources block.
            prose = answer.text.split("\n\nSources (exact", 1)[0].strip()
            _emit({
                "question": answer.question, "answer": prose,
                "llmUsed": answer.llm_used, "llmModel": answer.llm_model,
                "note": answer.note,
                "sources": [_hit_dict(h) for h in answer.sources],
            })
            return 0
        print(answer.text)
        return 0 if answer.sources else 1

    if args.command == "list":
        docs = list_documents(paths)
        if as_json:
            _emit({"documents": docs})
            return 0
        if not docs:
            print("Index is empty. Run: second-brain index")
            return 1
        for d in docs:
            print(f"{d['path']}  ({d['chunk_count']} chunks, sha256:{d['sha256'][:16]}…)")
        return 0

    if args.command == "graph":
        _ensure_indexed(paths)
        payload = build_graph(paths)
        if as_json:
            _emit(payload)
        else:
            s = payload["stats"]
            print(f"Brain graph: {s['docs']} node(s), {s['edges']} edge(s), {s['chunks']} chunk(s).")
            print("Use --json for the machine-readable graph (Phase 2 web UI).")
        return 0

    if args.command == "status":
        files = list_vault_files(paths)
        docs, chunks = indexed_counts(paths)
        from . import ollama
        if as_json:
            _emit({
                "root": str(paths.root), "vault": str(paths.vault),
                "files": len(files), "docs": docs, "chunks": chunks, "db": str(paths.db),
                "ollama": {"available": ollama.is_available(),
                           "model": ollama.default_model()},
            })
            return 0
        print(f"Project root : {paths.root}")
        print(f"Vault        : {paths.vault}  ({len(files)} file(s))")
        print(f"Index        : {paths.db}  ({docs} doc(s), {chunks} chunk(s))")
        print(f"Ollama       : {'available' if ollama.is_available() else 'not reachable'}"
              f" (model: {ollama.default_model()})")
        return 0

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
