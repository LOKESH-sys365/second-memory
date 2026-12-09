"""Project paths. Everything lives under one project root:

    second-brain/
      vault/notes/       <- notes you write / save here
      vault/documents/   <- documents & folders you import here
      vault/inbox/       <- drop anything here, then run `index`
      data/index.db      <- the searchable index (built, disposable)
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def project_root(explicit: str | Path | None = None) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    env = os.environ.get("SECOND_BRAIN_ROOT")
    if env:
        return Path(env).expanduser().resolve()
    cwd = Path.cwd()
    if (cwd / "vault").is_dir() or (cwd / "pyproject.toml").is_file():
        return cwd.resolve()
    # src/second_brain/config.py -> parents[2] is the project root
    return Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Paths:
    root: Path
    vault: Path
    notes: Path
    documents: Path
    inbox: Path
    data: Path
    db: Path

    @classmethod
    def for_root(cls, root: str | Path) -> "Paths":
        root = Path(root).expanduser().resolve()
        vault = root / "vault"
        return cls(
            root=root,
            vault=vault,
            notes=vault / "notes",
            documents=vault / "documents",
            inbox=vault / "inbox",
            data=root / "data",
            db=root / "data" / "index.db",
        )

    def ensure_dirs(self) -> None:
        for p in (self.notes, self.documents, self.inbox, self.data):
            p.mkdir(parents=True, exist_ok=True)

    def rel(self, path: Path) -> str:
        """Path relative to project root, posix-style (stable on Windows)."""
        try:
            return path.resolve().relative_to(self.root).as_posix()
        except ValueError:
            return path.resolve().as_posix()


def get_paths(explicit_root: str | Path | None = None) -> Paths:
    paths = Paths.for_root(project_root(explicit_root))
    paths.ensure_dirs()
    return paths
