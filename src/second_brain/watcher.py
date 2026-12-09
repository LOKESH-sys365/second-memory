"""Watch the Downloads folder with watchdog (Phase 4).

Rules:
  * Only documents are read (same filter as downloads.py).
  * NOTHING is ever deleted from the brain without the user deciding.
    When an indexed file is deleted/moved away:

        Title: notes.pdf is no longer in Downloads
        Body: The file was moved or deleted. Its saved notes are still
              in your Second Brain—remove them or keep them archived?

    the document is marked status="missing" in the DB; the web UI shows
    that prompt and the user's choice (remove / archive) is applied
    via `missing remove|archive`.
"""

from __future__ import annotations

import time
from pathlib import Path

from .config import Paths
from .downloads import default_downloads_folder, skip_reason
from .store import index_external_file, mark_missing, remove_document

try:  # watchdog is an optional extra: pip install -e ".[watch]"
    from watchdog.events import FileSystemEventHandler
except ImportError:  # pragma: no cover - exercised only without watchdog
    class FileSystemEventHandler:  # type: ignore[no-redef]
        pass


def notify_missing(path: Path) -> None:
    print(f"Title: {path.name} is no longer in Downloads")
    print(
        "Body: The file was moved or deleted. Its saved notes are still in your "
        "Second Brain—remove them or keep them archived?"
    )


class DownloadsHandler(FileSystemEventHandler):
    """Watchdog handler for the Downloads folder (documents only)."""

    def __init__(self, paths: Paths, folder: Path):
        super().__init__()
        self.paths = paths
        self.folder = Path(folder).resolve()
        self._last_index_at: dict[str, float] = {}

    # -- helpers ------------------------------------------------------
    def _index_file(self, path: Path) -> None:
        reason = skip_reason(path)
        if reason:
            print(f"skip: {path.name} ({reason})")
            return
        last = self._last_index_at.get(str(path), 0.0)
        now = time.monotonic()
        if now - last < 1.5:  # modified events fire in bursts while saving
            return
        self._last_index_at[str(path)] = now
        for _attempt in range(3):
            try:
                result = index_external_file(self.paths, path)
                break
            except OSError:  # file still being written / locked by browser
                time.sleep(0.5)
        else:
            print(f"error: could not index {path.name} (file locked?)")
            return
        if result["status"] == "indexed":
            print(f"indexed: {path.name} ({result['chunks']} chunk(s))")
        elif result["status"] == "error":
            print(f"error: {path.name} — {result.get('reason')}")

    def _missing(self, path: Path) -> None:
        if path.suffix.lower() in {".pdf", ".txt", ".md", ".markdown"}:
            if mark_missing(self.paths, path):
                notify_missing(path)

    # -- watchdog events ----------------------------------------------
    def on_created(self, event):
        if not event.is_directory:
            self._index_file(Path(event.src_path))

    def on_modified(self, event):
        if not event.is_directory:
            self._index_file(Path(event.src_path))

    def on_deleted(self, event):
        if event.is_directory:
            return
        path = Path(event.src_path)
        if path.suffix.lower() in {".pdf", ".txt", ".md", ".markdown"}:
            if mark_missing(self.paths, path):  # set status = "missing" in your DB
                notify_missing(path)

    def on_moved(self, event):
        if event.is_directory:
            return
        src = Path(event.src_path)
        dest = Path(event.dest_path)
        if dest.parent.resolve() == src.parent.resolve():
            # Renamed inside Downloads: swap paths seamlessly, no prompt.
            remove_document(self.paths, src)
            self._index_file(dest)
        else:
            # Moved out of Downloads (or into a subfolder): treated as gone,
            # unless the destination is still inside the watched folder.
            try:
                dest.resolve().relative_to(self.folder)
                self._index_file(dest)
                remove_document(self.paths, src)
            except ValueError:
                self._missing(src)


def watch_downloads(paths: Paths, folder: Path | None = None) -> None:
    """Initial filtered scan, then watch forever (Ctrl+C to stop)."""
    try:
        from watchdog.observers import Observer
    except ImportError as exc:
        raise RuntimeError(
            "watchdog is not installed. Run: pip install watchdog"
        ) from exc

    from .downloads import scan_downloads

    folder = Path(folder).expanduser().resolve() if folder else default_downloads_folder()
    report = scan_downloads(paths, folder)
    print(
        f"Downloads scan: {len(report['indexed'])} indexed, "
        f"{len(report['unchanged'])} unchanged, "
        f"{len(report['skipped'])} skipped (filtered), "
        f"{len(report['errors'])} error(s)."
    )
    print(f"Watching {folder} — only documents (.pdf/.txt/.md) are read. Ctrl+C to stop.")

    handler = DownloadsHandler(paths, folder)
    observer = Observer()
    observer.schedule(handler, str(folder), recursive=False)
    observer.start()
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        observer.stop()
        observer.join()
