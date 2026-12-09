"""Command line: add / import / index / search / ask / list / status."""

from __future__ import annotations

import argparse
import sys

from . import __version__
from .answer import ask, format_citation
from .config import get_paths
from .store import index_all, indexed_counts, list_documents, search
from .vault import VAULT_SUBDIRS, import_path, list_vault_files, save_note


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
    p.add_argument("--version", action="version", version=f"second-brain {__version__} (phase 1)")
    sub = p.add_subparsers(dest="command", required=True)

    a = sub.add_parser("add", help="Save a note into vault/notes/")
    a.add_argument("title", help='Note title, e.g. "Project plan"')
    a.add_argument("--text", required=True, help="Note body text")

    i = sub.add_parser("import", help="Import a file or folder (.md/.txt/.pdf) into the vault")
    i.add_argument("path", help="File or folder to import")
    i.add_argument("--to", default="documents", choices=list(VAULT_SUBDIRS),
                   help="Vault subfolder (default: documents)")

    sub.add_parser("index", help="Rebuild the searchable index from the vault")

    s = sub.add_parser("search", help="Keyword-search your vault (exact passages back)")
    s.add_argument("query")
    s.add_argument("--limit", type=int, default=5)

    q = sub.add_parser("ask", help="Ask a question; answer cites exact sources")
    q.add_argument("question")
    q.add_argument("--limit", type=int, default=6)
    q.add_argument("--no-llm", action="store_true",
                   help="Skip local AI; return exact retrieved passages only")
    q.add_argument("--model", default=None, help="Ollama model (default: llama3.2:3b)")

    sub.add_parser("list", help="List indexed documents with their hashes")
    sub.add_parser("status", help="Show vault + index status")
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

    if args.command == "add":
        dest = save_note(paths, args.title, args.text)
        print(f"Saved: {paths.rel(dest)}")
        _print_stats(index_all(paths))
        return 0

    if args.command == "import":
        created = import_path(paths, args.path, to=args.to)
        for f in created:
            print(f"Imported: {paths.rel(f)}")
        if not created:
            print("Nothing imported (no supported .md/.txt/.pdf files found).")
            return 1
        _print_stats(index_all(paths))
        return 0

    if args.command == "index":
        _print_stats(index_all(paths))
        return 0

    if args.command == "search":
        _ensure_indexed(paths)
        hits = search(paths, args.query, limit=args.limit)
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
        print(answer.text)
        return 0 if answer.sources else 1

    if args.command == "list":
        docs = list_documents(paths)
        if not docs:
            print("Index is empty. Run: second-brain index")
            return 1
        for d in docs:
            print(f"{d['path']}  ({d['chunk_count']} chunks, sha256:{d['sha256'][:16]}…)")
        return 0

    if args.command == "status":
        files = list_vault_files(paths)
        docs, chunks = indexed_counts(paths)
        from . import ollama
        print(f"Project root : {paths.root}")
        print(f"Vault        : {paths.vault}  ({len(files)} file(s))")
        print(f"Index        : {paths.db}  ({docs} doc(s), {chunks} chunk(s))")
        print(f"Ollama       : {'available' if ollama.is_available() else 'not reachable'}"
              f" (model: {ollama.default_model()})")
        return 0

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
