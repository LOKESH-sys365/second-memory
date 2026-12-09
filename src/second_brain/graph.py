"""Brain graph for the Phase 2 frontend.

Nodes  = indexed documents (one per file in the vault).
Edges  = connections between documents, from two signals:
           * explicit  — [[wikilinks]] / markdown links inside the text
           * shared    — TF-IDF cosine similarity of content words

Pruning is deliberate (the frontend must not become white noise):
explicit links always survive; shared edges are kept only if they are
in the top-K (4) strongest edges of at least one endpoint, and only
above a similarity threshold.
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from pathlib import Path

from .config import Paths
from .store import STOPWORDS, connect
from .vault import slugify

MIN_TERM_LEN = 4
SHARED_THRESHOLD = 0.08
TOP_K = 4


def _terms(text: str) -> Counter:
    words = re.findall(r"[a-z][a-z'-]{2,}", text.lower())
    return Counter(w.strip("'") for w in words
                   if len(w) >= MIN_TERM_LEN and w not in STOPWORDS)


def _kind_of(rel_path: str) -> str:
    parts = Path(rel_path).parts
    # vault/<kind>/... -> notes|documents|inbox
    if len(parts) >= 2 and parts[0] == "vault":
        return parts[1]
    # Anything else is an external source folder (Phase 4: Downloads).
    return "downloads"


def _resolve_link(target: str, by_key: dict[str, str]) -> str | None:
    key = slugify(target)
    return by_key.get(key)


def build_graph(paths: Paths) -> dict:
    conn = connect(paths)
    try:
        docs = [dict(r) for r in conn.execute(
            "SELECT path, title, sha256, size_bytes, chunk_count, status"
            " FROM documents ORDER BY path"
        ).fetchall()]
        chunk_rows = conn.execute(
            "SELECT d.path AS path, c.text AS text, c.chunk_index AS idx"
            " FROM chunks c JOIN documents d ON d.id = c.doc_id"
            " ORDER BY d.path, c.chunk_index"
        ).fetchall()
    finally:
        conn.close()

    texts: dict[str, list[str]] = defaultdict(list)
    for r in chunk_rows:
        texts[r["path"]].append(r["text"])

    nodes = []
    counters: dict[str, Counter] = {}
    full_text: dict[str, str] = {}
    for doc in docs:
        path = doc["path"]
        joined = "\n".join(texts.get(path, []))
        full_text[path] = joined
        counters[path] = _terms(joined)
        excerpt = (texts.get(path, [""])[0] if texts.get(path) else "")[:400].strip()
        nodes.append({
            "id": path,
            "title": doc["title"],
            "kind": _kind_of(path),
            "path": path,
            "sha256": doc["sha256"],
            "sizeBytes": doc["size_bytes"],
            "chunkCount": doc["chunk_count"],
            "excerpt": excerpt,
            "terms": [t for t, _ in counters[path].most_common(5)],
            "status": doc.get("status") or "present",
        })

    # TF-IDF vectors
    n_docs = max(len(docs), 1)
    df: Counter = Counter()
    for counter in counters.values():
        for term in counter:
            df[term] += 1

    def vector(counter: Counter) -> dict[str, float]:
        vec = {}
        for term, count in counter.items():
            idf = math.log((n_docs + 1) / (df[term] + 1)) + 1.0
            vec[term] = (1.0 + math.log(count)) * idf
        return vec

    vectors = {p: vector(c) for p, c in counters.items()}
    norms = {p: math.sqrt(sum(v * v for v in vec.values())) or 1.0
             for p, vec in vectors.items()}

    def cosine(a: str, b: str) -> float:
        va, vb = vectors[a], vectors[b]
        if len(va) > len(vb):
            va, vb = vb, va
        dot = sum(w * vb.get(t, 0.0) for t, w in va.items())
        return dot / (norms[a] * norms[b]) if dot else 0.0

    edges: dict[tuple[str, str], dict] = {}

    def add_edge(src: str, dst: str, weight: float, kind: str) -> None:
        if src == dst:
            return
        key = tuple(sorted((src, dst)))
        existing = edges.get(key)
        if existing is None or weight > existing["weight"] or kind == "link":
            edges[key] = {
                "source": key[0], "target": key[1],
                "weight": round(float(weight), 4), "kind": kind,
            }

    # 1) Explicit [[wikilinks]] and markdown file links
    by_key: dict[str, str] = {}
    for doc in docs:
        by_key[slugify(doc["title"])] = doc["path"]
        by_key[slugify(Path(doc["path"]).stem)] = doc["path"]

    for doc in docs:
        src = doc["path"]
        text = full_text.get(src, "")
        targets = re.findall(r"\[\[([^\]]+)\]\]", text)
        targets += [m for m in re.findall(r"\]\(([^)]+)\)", text)
                    if m.lower().endswith((".md", ".markdown", ".txt"))]
        for raw in targets:
            target = raw.split("#")[0].strip()
            dst = _resolve_link(target, by_key)
            if dst:
                add_edge(src, dst, 1.0, "link")

    # 2) Shared-vocabulary similarity (all pairs; personal vaults are small)
    paths_list = [d["path"] for d in docs]
    for i, a in enumerate(paths_list):
        for b in paths_list[i + 1:]:
            score = cosine(a, b)
            if score >= SHARED_THRESHOLD:
                add_edge(a, b, score, "shared")

    # 3) Prune shared edges to top-K per endpoint (explicit links exempt).
    incident: dict[str, list[dict]] = defaultdict(list)
    for edge in edges.values():
        incident[edge["source"]].append(edge)
        incident[edge["target"]].append(edge)
    keep: set[tuple[str, str]] = set()
    for node_id, node_edges in incident.items():
        ranked = sorted(node_edges, key=lambda e: e["weight"], reverse=True)
        for edge in ranked[:TOP_K]:
            keep.add(tuple(sorted((edge["source"], edge["target"]))))
    pruned = [e for e in edges.values()
              if e["kind"] == "link" or tuple(sorted((e["source"], e["target"]))) in keep]
    pruned.sort(key=lambda e: (e["source"], e["target"]))

    total_chunks = sum(d["chunk_count"] for d in docs)
    return {
        "nodes": nodes,
        "edges": pruned,
        "stats": {"docs": len(docs), "chunks": total_chunks, "edges": len(pruned)},
    }
