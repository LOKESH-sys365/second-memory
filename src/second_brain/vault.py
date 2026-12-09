"""Saving into the vault: write notes, import files/folders."""

from __future__ import annotations

import re
import shutil
from datetime import date
from pathlib import Path

from .config import Paths
from .ingest import SUPPORTED_EXTENSIONS

VAULT_SUBDIRS = ("notes", "documents", "inbox")


def slugify(title: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", title.strip().lower()).strip("-")
    return slug or "untitled"


def _unique_path(dest: Path) -> Path:
    if not dest.exists():
        return dest
    stem, suffix, parent = dest.stem, dest.suffix, dest.parent
    n = 2
    while True:
        candidate = parent / f"{stem}-{n}{suffix}"
        if not candidate.exists():
            return candidate
        n += 1


def save_note(paths: Paths, title: str, body: str) -> Path:
    """Save a note as vault/notes/<slug>.md and return its path."""
    paths.ensure_dirs()
    dest = _unique_path(paths.notes / f"{slugify(title)}.md")
    body = body.strip()
    text = f"# {title.strip()}\n\n" if not body.startswith("# ") else ""
    if body and not text:
        text = body + "\n"
    elif body:
        text += body + "\n"
    text += f"\n<!-- saved {date.today().isoformat()} by second-brain -->\n"
    dest.write_text(text, encoding="utf-8")
    return dest


def import_path(paths: Paths, source: str | Path, to: str = "documents") -> list[Path]:
    """Copy a file or a whole folder (.md/.txt/.pdf) into the vault.

    Returns the list of vault paths created. If the source is already
    inside the vault it is left in place (no duplicate copy).
    """
    if to not in VAULT_SUBDIRS:
        raise ValueError(f"--to must be one of {VAULT_SUBDIRS}, got {to!r}")
    paths.ensure_dirs()
    src = Path(source).expanduser().resolve()
    if not src.exists():
        raise FileNotFoundError(f"Not found: {src}")
    dest_dir = getattr(paths, to)
    dest_dir.mkdir(parents=True, exist_ok=True)

    def copy_one(file: Path, base: Path | None = None) -> Path | None:
        if file.suffix.lower() not in SUPPORTED_EXTENSIONS:
            return None
        try:
            file.resolve().relative_to(paths.vault)
            return file  # already in vault: keep original location
        except ValueError:
            pass
        rel = file.relative_to(base) if base else Path(file.name)
        dest = _unique_path(dest_dir / rel)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(file, dest)
        return dest

    created: list[Path] = []
    if src.is_file():
        out = copy_one(src)
        if out is None:
            raise ValueError(
                f"Unsupported file type {src.suffix!r}. Supported: .md, .txt, .pdf"
            )
        created.append(out)
    else:
        for file in sorted(src.rglob("*")):
            if file.is_file():
                out = copy_one(file, base=src)
                if out is not None:
                    created.append(out)
    return created


def list_vault_files(paths: Paths) -> list[Path]:
    paths.ensure_dirs()
    files: list[Path] = []
    for sub in VAULT_SUBDIRS:
        for file in sorted(getattr(paths, sub).rglob("*")):
            if file.is_file() and file.suffix.lower() in SUPPORTED_EXTENSIONS:
                files.append(file)
    return files
