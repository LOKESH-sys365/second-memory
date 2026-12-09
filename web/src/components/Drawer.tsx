"use client";

/**
 * Side drawer (right on desktop, bottom sheet on mobile).
 * This — not floating tags over the brain — is where explanations live:
 * node details, neighbours, excerpts, and cited AI answers.
 */

import type { AskPayload, BrainNode } from "@/lib/types";
import { kindColor } from "@/lib/graph";

interface Props {
  mode: "node" | "answer" | null;
  node: BrainNode | null;
  hop1: BrainNode[];
  hop2: BrainNode[];
  answer: AskPayload | null;
  asking: boolean;
  askError: string | null;
  onClose: () => void;
  onSelectNode: (id: string) => void;
  onAskAbout: (node: BrainNode) => void;
  onDecideMissing?: (path: string, decision: "remove" | "archive") => void;
}

function KindDot({ kind }: { kind: string }) {
  return (
    <span
      className="kind-dot"
      style={{ background: kindColor(kind) }}
      aria-hidden
    />
  );
}

export default function Drawer(p: Props) {
  if (p.mode === null) return null;

  if (p.mode === "answer") {
    return (
      <aside className="drawer" role="complementary" aria-label="Answer">
        <div className="drawer-head">
          <h2>Answer</h2>
          <button className="icon-btn" onClick={p.onClose} aria-label="Close panel">
            ✕
          </button>
        </div>
        {p.asking ? (
          <p className="drawer-muted">Thinking… searching your vault first, then the local AI.</p>
        ) : p.askError ? (
          <p className="drawer-error">{p.askError}</p>
        ) : p.answer ? (
          <>
            <p className="answer-badge">
              {p.answer.llmUsed
                ? `Local AI · ${p.answer.llmModel ?? "ollama"} (answers only from your sources)`
                : "Exact passages from your vault (AI skipped/unavailable)"}
            </p>
            <div className="answer-prose">
              {p.answer.answer.split(/\n+/).map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </div>
            {p.answer.sources.length > 0 && (
              <>
                <h3 className="drawer-h3">Exact sources</h3>
                <ol className="source-list">
                  {p.answer.sources.map((s, i) => (
                    <li key={i}>
                      <button
                        className="source-card"
                        onClick={() => p.onSelectNode(s.path)}
                        title="Show this document in the brain"
                      >
                        <span className="source-path">
                          [{i + 1}] {s.path} — chunk {s.chunkIndex}, lines {s.startLine}-{s.endLine}
                          {s.page ? `, page ${s.page}` : ""}, sha256:{s.sha256.slice(0, 8)}…
                          {s.status === "missing" ? " · missing from Downloads" : ""}
                          {s.status === "archived" ? " · archived" : ""}
                        </span>
                        <span className="source-excerpt">“{s.text.trim()}”</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </>
        ) : (
          <p className="drawer-muted">Ask a question below and the answer will appear here with its exact sources.</p>
        )}
      </aside>
    );
  }

  const node = p.node;
  if (!node) return null;

  const neighborRow = (n: BrainNode) => (
    <li key={n.id}>
      <button className="neighbor-row" onClick={() => p.onSelectNode(n.id)}>
        <KindDot kind={n.kind} />
        <span className="neighbor-title">{n.title}</span>
        <span className="neighbor-meta">{n.chunkCount} chunk{n.chunkCount === 1 ? "" : "s"}</span>
      </button>
    </li>
  );

  return (
    <aside className="drawer" role="complementary" aria-label="Document details">
      <div className="drawer-head">
        <span className="kind-chip">
          <KindDot kind={node.kind} /> {node.kind}
        </span>
        <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {node.status === "missing" && <span className="status-chip missing">missing</span>}
          {node.status === "archived" && <span className="status-chip archived">archived</span>}
          <button className="icon-btn" onClick={p.onClose} aria-label="Close panel">
            ✕
          </button>
        </span>
      </div>
      <h2 className="drawer-title">{node.title}</h2>
      <p className="drawer-path">{node.path}</p>

      {node.status === "missing" && (
        <div className="drawer-banner" role="alert">
          <strong>{node.path.split(/[\\/]/).pop()} is no longer in Downloads</strong>
          <p>
            The file was moved or deleted. Its saved notes are still in your Second
            Brain—remove them or keep them archived?
          </p>
          {p.onDecideMissing && (
            <div className="missing-actions">
              <button
                className="btn-danger"
                onClick={() => p.onDecideMissing?.(node.id, "remove")}
              >
                Remove from brain
              </button>
              <button
                className="primary-btn"
                onClick={() => p.onDecideMissing?.(node.id, "archive")}
              >
                Keep archived
              </button>
            </div>
          )}
        </div>
      )}

      <dl className="meta-grid">
        <div>
          <dt>Chunks</dt>
          <dd>{node.chunkCount}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>{node.sizeBytes.toLocaleString()} bytes</dd>
        </div>
        <div>
          <dt>SHA-256</dt>
          <dd title={node.sha256}>{node.sha256.slice(0, 12)}…</dd>
        </div>
        <div>
          <dt>Links</dt>
          <dd>
            {p.hop1.length} direct · {p.hop2.length} nearby
          </dd>
        </div>
        <div>
          <dt>Orbit radius</dt>
          <dd>{node.orbit.radius.toFixed(2)}</dd>
        </div>
        <div>
          <dt>Revolves in</dt>
          <dd>{Math.round((2 * Math.PI) / node.orbit.speed)}s</dd>
        </div>
      </dl>

      {node.terms.length > 0 && (
        <div className="term-chips">
          {node.terms.map((t) => (
            <span key={t} className="term-chip">
              {t}
            </span>
          ))}
        </div>
      )}

      {node.excerpt && (
        <>
          <h3 className="drawer-h3">First passage (verbatim)</h3>
          <blockquote className="excerpt">“{node.excerpt}”</blockquote>
        </>
      )}

      <button className="primary-btn drawer-ask" onClick={() => p.onAskAbout(node)}>
        Ask AI about this document
      </button>

      <h3 className="drawer-h3">Directly linked · 1 hop</h3>
      {p.hop1.length ? (
        <ul className="neighbor-list hop1">{p.hop1.map(neighborRow)}</ul>
      ) : (
        <p className="drawer-muted">No direct links found for this document yet.</p>
      )}

      <h3 className="drawer-h3">Nearby · 2 hops</h3>
      {p.hop2.length ? (
        <ul className="neighbor-list hop2">{p.hop2.map(neighborRow)}</ul>
      ) : (
        <p className="drawer-muted">Nothing within 2 hops.</p>
      )}
    </aside>
  );
}
