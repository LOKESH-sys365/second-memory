"""Downloads folder: strict filtering + in-place indexing (Phase 4).

Downloads is messy — installers, zips, partial downloads, junk.
Only real documents are ever read:

    allowed   .pdf .txt .md .markdown
    skipped   everything else (.exe/.msi installers, .zip archives,
              images, media, hidden/temp/partial files, 0-byte files,
              files over the size cap) — each with a recorded reason.

Original files are never moved or modified; we only read them.
"""

from __future__ import annotations

from pathlib import Path

from .config import Paths
from .store import index_external_file

ALLOWED_EXT = {".pdf", ".txt", ".md", ".markdown"}
MAX_FILE_BYTES = 64 * 1024 * 1024  # 64 MB — larger files are skipped, not read
TEMP_SUFFIXES = {".crdownload", ".part", ".partial", ".download", ".tmp"}


def default_downloads_folder() -> Path:
    return Path.home() / "Downloads"


def skip_reason(path: Path) -> str | None:
    """Return why a file must NOT be read, or None if it may be indexed."""
    name = path.name
    suffix = path.suffix.lower()
    if name.startswith(".") or name.startswith("~$"):
        return "hidden/temp file"
    if suffix in TEMP_SUFFIXES or any(name.lower().endswith(s) for s in TEMP_SUFFIXES):
        return "partial download"
    if suffix not in ALLOWED_EXT:
        return f"not a document ({suffix or 'no extension'})"
    try:
        size = path.stat().st_size
    except OSError:
        return "unreadable"
    if size == 0:
        return "empty file"
    if size > MAX_FILE_BYTES:
        return f"too large ({size // (1024 * 1024)} MB > {MAX_FILE_BYTES // (1024 * 1024)} MB cap)"
    return None


def scan_downloads(paths: Paths, folder: Path | None = None) -> dict:
    """Scan one folder (non-recursive), index every allowed document
    in place, and report exactly what was read vs skipped and why."""
    folder = Path(folder).expanduser().resolve() if folder else default_downloads_folder()
    report: dict = {
        "folder": folder.as_posix(),
        "indexed": [],     # [path]
        "unchanged": [],   # [path]
        "skipped": [],     # [{path, reason}]
        "errors": [],      # [{path, reason}]
    }
    if not folder.is_dir():
        report["errors"].append({"path": folder.as_posix(), "reason": "folder not found"})
        return report

    for entry in sorted(folder.iterdir(), key=lambda p: p.name.lower()):
        if not entry.is_file():
            continue
        reason = skip_reason(entry)
        if reason:
            report["skipped"].append(
                {"path": entry.resolve().as_posix(), "reason": reason}
            )
            continue
        result = index_external_file(paths, entry)
        if result["status"] == "indexed":
            report["indexed"].append(result["path"])
        elif result["status"] == "unchanged":
            report["unchanged"].append(result["path"])
        else:
            report["errors"].append(
                {"path": result["path"], "reason": result.get("reason", "error")}
            )
    return report
