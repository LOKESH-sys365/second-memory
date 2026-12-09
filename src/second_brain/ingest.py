"""Read files and split them into chunks — WITHOUT losing provenance.

Every chunk remembers exactly where it came from:
  file path, chunk number, character offsets, line range (or PDF page),
  and the document's SHA-256 hash (computed in store.py).

That provenance is what lets every later answer point back to the
exact source words.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

SUPPORTED_EXTENSIONS = {".md", ".markdown", ".txt", ".pdf"}


@dataclass
class Chunk:
    index: int            # 0-based chunk number inside the document
    text: str             # verbatim excerpt from the source
    start_char: int
    end_char: int
    start_line: int       # 1-based
    end_line: int         # 1-based, inclusive
    page: int | None = None   # PDF page number, if known


def extract_pages(path: Path) -> tuple[str, list[tuple[int, int, int]]]:
    """Return (full_text, [(start_char, end_char, page_number), ...]).

    For .md/.txt the page list is empty. For .pdf it maps offsets to pages.
    """
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return _extract_pdf(path)
    if suffix in SUPPORTED_EXTENSIONS:
        # utf-8-sig silently drops a BOM; errors='replace' never crashes import.
        return path.read_text(encoding="utf-8-sig", errors="replace"), []
    raise ValueError(f"Unsupported file type: {path.suffix} (use .md, .txt or .pdf)")


def _extract_pdf(path: Path) -> tuple[str, list[tuple[int, int, int]]]:
    try:
        import pymupdf  # PyMuPDF, optional dependency: pip install -e ".[pdf]"
    except ImportError:
        try:
            from pypdf import PdfReader  # fallback reader
        except ImportError as exc:
            raise RuntimeError(
                "PDF support needs PyMuPDF or pypdf. Install with: pip install -e \".[pdf]\""
            ) from exc
        reader = PdfReader(str(path))
        pages_text = [(page.extract_text() or "") for page in reader.pages]
    else:
        with pymupdf.open(str(path)) as doc:
            pages_text = [page.get_text() for page in doc]

    parts, ranges, pos = [], [], 0
    for i, page_text in enumerate(pages_text, start=1):
        if parts:
            parts.append("\n")
            pos += 1
        ranges.append((pos, pos + len(page_text), i))
        parts.append(page_text)
        pos += len(page_text)
    return "".join(parts), ranges


def _page_for_offset(offset: int, ranges: list[tuple[int, int, int]]) -> int | None:
    for start, end, page in ranges:
        if start <= offset < end:
            return page
    return ranges[-1][2] if ranges else None


def chunk_text(
    text: str,
    page_ranges: list[tuple[int, int, int]] | None = None,
    max_chars: int = 800,
    overlap_chars: int = 120,
) -> list[Chunk]:
    """Split text into ~max_chars chunks on line boundaries, with overlap.

    Over-long single lines are hard-split. Empty chunks are skipped.
    Line numbers and char offsets are preserved for exact citations.
    """
    page_ranges = page_ranges or []
    lines = text.splitlines(keepends=True)
    if not lines:
        return []

    line_starts: list[int] = []
    pos = 0
    for line in lines:
        line_starts.append(pos)
        pos += len(line)

    def line_no(offset: int) -> int:
        # 1-based line number containing `offset` (binary search by hand-safe scan
        # is fine at personal-vault scale; keep it simple and correct).
        lo, hi = 0, len(line_starts) - 1
        while lo <= hi:
            mid = (lo + hi) // 2
            if line_starts[mid] <= offset:
                if mid == len(line_starts) - 1 or line_starts[mid + 1] > offset:
                    return mid + 1
                lo = mid + 1
            else:
                hi = mid - 1
        return 1

    chunks: list[Chunk] = []

    def emit(start_char: int, end_char: int, raw: str) -> None:
        stripped = raw.strip()
        if not stripped:
            return
        chunks.append(
            Chunk(
                index=len(chunks),
                text=stripped,
                start_char=start_char,
                end_char=end_char,
                start_line=line_no(start_char),
                end_line=max(line_no(start_char), line_no(max(start_char, end_char - 1))),
                page=_page_for_offset(start_char, page_ranges),
            )
        )

    i = 0
    while i < len(lines):
        start_char = line_starts[i]
        buf_len = 0
        j = i
        while j < len(lines):
            line = lines[j]
            # Hard-split a single very long line.
            if j == i and len(line) > max_chars:
                for k in range(0, len(line), max_chars):
                    piece = line[k : k + max_chars]
                    emit(start_char + k, start_char + k + len(piece), piece)
                i += 1
                break
            if buf_len and buf_len + len(line) > max_chars:
                break
            buf_len += len(line)
            j += 1
        else:
            j = len(lines)

        if j > i:
            raw = "".join(lines[i:j])
            emit(start_char, start_char + len(raw), raw)
            if j >= len(lines):
                break  # consumed the rest of the file: no overlap tail needed
            # Overlap: next chunk re-includes the last ~overlap_chars of lines.
            nxt = j
            overlap_len = 0
            k = j - 1
            while k >= i and overlap_len < overlap_chars:
                overlap_len += len(lines[k])
                nxt = k
                k -= 1
            i = max(nxt, i + 1)
        # if j == i (shouldn't happen) loop would spin; advance defensively
        if j == i:
            i += 1

    return chunks


def chunk_file(path: Path) -> tuple[list[Chunk], str]:
    text, ranges = extract_pages(path)
    return chunk_text(text, ranges), text
