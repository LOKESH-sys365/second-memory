"use client";

/**
 * Phase 2 shell: 3D brain canvas + HUD + side drawer.
 *
 * Layout rules from the brief:
 *  - Most links faint; only 1–2 hops from the active node light up.
 *  - Small/coarse-pointer screens never load WebGL — they get the
 *    static 2D canvas renderer instead (battery).
 *  - No floating labels: hovered/active name goes in a small HUD chip,
 *    everything explanatory lives in the side drawer / bottom sheet.
 */

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type {
  AskPayload,
  GraphPayload,
  MissingDoc,
  SourceHit,
  StatusPayload,
} from "@/lib/types";
import { bfsHops, buildAdjacency, layoutGraph } from "@/lib/graph";
import BrainCanvas2D from "./BrainCanvas2D";
import Drawer from "./Drawer";

const BrainScene3D = dynamic(() => import("./BrainScene3D"), { ssr: false });

type DrawerMode = "node" | "answer" | null;

function useMobileRenderer() {
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(
      "(max-width: 767px), (pointer: coarse) and (max-width: 1024px)",
    );
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return mobile;
}

interface Props {
  initial: GraphPayload | null;
  initialError: string | null;
}

export default function BrainApp({ initial, initialError }: Props) {
  const isMobile = useMobileRenderer();
  const [graph, setGraph] = useState<GraphPayload | null>(initial);
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SourceHit[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  const [question, setQuestion] = useState("");
  const [useLlm, setUseLlm] = useState(true);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<AskPayload | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const [missingList, setMissingList] = useState<MissingDoc[]>([]);
  const [dismissedMissing, setDismissedMissing] = useState<string[]>([]);
  const [scanningDl, setScanningDl] = useState(false);

  const uploadRef = useRef<HTMLInputElement>(null);

  const nodes = useMemo(
    () => (graph ? layoutGraph(graph.nodes, graph.edges) : []),
    [graph],
  );
  const edges = useMemo(() => graph?.edges ?? [], [graph]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const adjacency = useMemo(() => buildAdjacency(edges), [edges]);

  const effectiveActive = selectedId ?? hoveredId;
  const hops = useMemo(
    () => bfsHops(adjacency, effectiveActive, 2),
    [adjacency, effectiveActive],
  );
  const activeNode = effectiveActive ? byId.get(effectiveActive) : undefined;
  const hop1Count = [...hops.values()].filter((d) => d === 1).length;
  const hop2Count = [...hops.values()].filter((d) => d === 2).length;

  const selectedHops = useMemo(
    () => bfsHops(adjacency, selectedId, 2),
    [adjacency, selectedId],
  );
  const drawerHop1 = nodes
    .filter((n) => selectedHops.get(n.id) === 1)
    .sort((a, b) => a.title.localeCompare(b.title));
  const drawerHop2 = nodes
    .filter((n) => selectedHops.get(n.id) === 2)
    .sort((a, b) => a.title.localeCompare(b.title));

  /* ---------------- notices / status / refresh ---------------- */
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        if (!cancelled && s && !s.error) setStatus(s as StatusPayload);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async (selectPath?: string) => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/graph");
      const data = (await res.json()) as GraphPayload & { error?: string };
      if (!res.ok || data.error) throw new Error(data.error ?? "Refresh failed");
      setGraph(data);
      if (selectPath) {
        setSelectedId(selectPath);
        setDrawerMode("node");
      } else if (selectedId && !data.nodes.some((n) => n.id === selectedId)) {
        setSelectedId(null);
        if (drawerMode === "node") setDrawerMode(null);
      }
      return data;
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Refresh failed");
      return null;
    } finally {
      setRefreshing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, drawerMode]);

  /* ---------------- Phase 4: Downloads + missing ---------------- */
  const fetchMissing = useCallback(async () => {
    try {
      const res = await fetch("/api/missing");
      const data = await res.json();
      if (res.ok && !data.error) setMissingList((data.missing as MissingDoc[]) ?? []);
    } catch {
      /* watcher UI is best-effort polling */
    }
  }, []);

  useEffect(() => {
    void fetchMissing();
    const iv = setInterval(() => void fetchMissing(), 10000);
    return () => clearInterval(iv);
  }, [fetchMissing]);

  const decideMissing = useCallback(
    async (path: string, decision: "remove" | "archive") => {
      try {
        const res = await fetch("/api/missing/decide", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path, decision }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error ?? "Decision failed");
        const name = path.split(/[\\/]/).pop() ?? path;
        setNotice(
          decision === "remove"
            ? `Removed ${name} and its saved notes from your brain.`
            : `Kept ${name} archived in your brain.`,
        );
        setMissingList((prev) => prev.filter((m) => m.path !== path));
        await fetchMissing();
        await refresh();
      } catch (e) {
        setNotice(e instanceof Error ? e.message : "Decision failed");
      }
    },
    [fetchMissing, refresh],
  );

  const scanDownloads = useCallback(async () => {
    if (scanningDl) return;
    setScanningDl(true);
    setNotice("Scanning Downloads — documents only, installers/zips/junk are filtered out…");
    try {
      const res = await fetch("/api/downloads/scan", { method: "POST" });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? "Scan failed");
      const n = (k: string) => (Array.isArray(data[k]) ? data[k].length : 0);
      setNotice(
        `Downloads: ${n("indexed")} indexed, ${n("unchanged")} unchanged, ` +
          `${n("skipped")} skipped (filtered), ${n("errors")} error(s).`,
      );
      await fetchMissing();
      await refresh();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Downloads scan failed");
    } finally {
      setScanningDl(false);
    }
  }, [fetchMissing, refresh, scanningDl]);

  /* ---------------- selection ---------------- */
  const selectNode = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) {
      setDrawerMode("node");
    } else {
      setDrawerMode((m) => (m === "node" ? null : m));
    }
  }, []);

  /* ---------------- search (debounced) ---------------- */
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchHits([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=8`, {
          signal: ctrl.signal,
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error ?? "Search failed");
        setSearchHits(data.hits as SourceHit[]);
        setSearchOpen(true);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setSearchHits([]);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [searchQuery]);

  /* ---------------- ask ---------------- */
  const askQuestion = useCallback(
    async (qText: string) => {
      const q = qText.trim();
      if (!q || asking) return;
      setAsking(true);
      setAskError(null);
      setAnswer(null);
      setDrawerMode("answer");
      try {
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, useLlm }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error ?? "Ask failed");
        setAnswer(data as AskPayload);
      } catch (e) {
        setAskError(
          e instanceof Error ? e.message : "Ask failed. Is Ollama running? Try scanned passages only.",
        );
      } finally {
        setAsking(false);
      }
    },
    [asking, useLlm],
  );

  const submitAsk = (e: FormEvent) => {
    e.preventDefault();
    void askQuestion(question);
  };

  /* ---------------- add note / upload ---------------- */
  const submitNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteText.trim() || savingNote) return;
    setSavingNote(true);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: noteTitle.trim(), text: noteText.trim() }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? "Save failed");
      setNotice(`Saved ${data.saved} — brain updated.`);
      setNoteTitle("");
      setNoteText("");
      setNoteOpen(false);
      await refresh(data.saved as string);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSavingNote(false);
    }
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const form = new FormData();
    for (const f of Array.from(files)) form.append("files", f);
    setNotice("Importing…");
    try {
      const res = await fetch("/api/import", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? "Import failed");
      const imported = (data.imported as string[]) ?? [];
      setNotice(
        imported.length
          ? `Imported ${imported.length} file(s) into the brain.`
          : "Nothing imported (supported types: .md, .txt, .pdf).",
      );
      await refresh(imported[0]);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Import failed");
    }
  };

  const stats = graph?.stats;
  const firstMissing = missingList.find((m) => !dismissedMissing.includes(m.path));

  return (
    <main className="app">
      {/* Brain canvas */}
      <div className="brain-canvas" aria-hidden={false}>
        {isMobile ? (
          <BrainCanvas2D
            nodes={nodes}
            edges={edges}
            activeId={effectiveActive ?? null}
            onHover={setHoveredId}
            onSelect={selectNode}
          />
        ) : (
          <BrainScene3D
            nodes={nodes}
            edges={edges}
            activeId={effectiveActive ?? null}
            onHover={setHoveredId}
            onSelect={selectNode}
          />
        )}
      </div>

      {/* Header HUD */}
      <header className="hud hud-top">
        <div className="brand">
          <span className="brand-icon" aria-hidden>🧠</span>
          <span className="brand-name">Second Brain</span>
          <span className="phase-badge">Phase 4 · Downloads</span>
        </div>

        <div className="hud-stats" aria-label="Vault statistics">
          {stats ? (
            <>
              <span>{stats.docs} docs</span>
              <span>{stats.chunks} chunks</span>
              <span>{stats.edges} links</span>
            </>
          ) : (
            <span>loading…</span>
          )}
          {status && (
            <span
              className={`ollama-pill ${status.ollama.available ? "on" : "off"}`}
              title={status.ollama.available ? `Ollama: ${status.ollama.model}` : "Ollama not reachable — answers will show exact passages"}
            >
              AI {status.ollama.available ? "on" : "off"}
            </span>
          )}
          {missingList.length > 0 && (
            <span className="missing-pill" title="Source files missing from Downloads — your decision needed">
              ⚠ {missingList.length} missing
            </span>
          )}
        </div>

        <div className="hud-actions">
          <div className="search-wrap">
            <input
              className="hud-input"
              type="search"
              placeholder="Search your vault…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => searchHits.length > 0 && setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
              aria-label="Search your vault"
            />
            {searchOpen && searchQuery.trim().length >= 2 && (
              <div className="search-results">
                {searchHits.length === 0 ? (
                  <p className="search-empty">No matches in your vault.</p>
                ) : (
                  searchHits.map((h, i) => (
                    <button
                      key={i}
                      className="search-hit"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectNode(h.path);
                        setSearchOpen(false);
                      }}
                    >
                      <span className="search-hit-title">{h.title}</span>
                      <span className="search-hit-path">{h.path} · lines {h.startLine}-{h.endLine}</span>
                      <span className="search-hit-text">“{h.text.trim().slice(0, 160)}”</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <button className="hud-btn" onClick={() => setNoteOpen((v) => !v)}>
            + Note
          </button>
          <button className="hud-btn" onClick={() => uploadRef.current?.click()}>
            Upload
          </button>
          <button
            className="hud-btn"
            onClick={() => void scanDownloads()}
            disabled={scanningDl}
            title="Scan Downloads (~/Downloads): documents only — installers, zips and junk are filtered out"
          >
            {scanningDl ? "Scanning…" : "⤓ Downloads"}
          </button>
          <input
            ref={uploadRef}
            type="file"
            accept=".md,.markdown,.txt,.pdf"
            multiple
            hidden
            onChange={(e) => {
              void handleUpload(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            className="hud-btn"
            onClick={() => void refresh()}
            disabled={refreshing}
            title="Re-read the vault and rebuild the brain"
          >
            {refreshing ? "…" : "⟳"}
          </button>
        </div>
      </header>

      {/* Missing-file prompt — the user always decides, never auto-delete */}
      {firstMissing && (
        <div className="hud missing-card" role="alert">
          <div className="missing-card-head">
            <strong>
              Title: {firstMissing.path.split(/[\\/]/).pop()} is no longer in Downloads
            </strong>
            <button
              className="icon-btn"
              onClick={() =>
                setDismissedMissing((d) => [...d, firstMissing.path])
              }
              aria-label="Decide later"
            >
              ✕
            </button>
          </div>
          <p>
            Body: The file was moved or deleted. Its saved notes are still in your
            Second Brain—remove them or keep them archived?
          </p>
          {missingList.length > 1 && (
            <p className="missing-more">
              +{missingList.length - 1} more missing document(s) awaiting your decision.
            </p>
          )}
          <div className="missing-actions">
            <button
              className="btn-danger"
              onClick={() => void decideMissing(firstMissing.path, "remove")}
            >
              Remove from brain
            </button>
            <button
              className="primary-btn"
              onClick={() => void decideMissing(firstMissing.path, "archive")}
            >
              Keep archived
            </button>
            <button
              className="hud-btn"
              onClick={() => setDismissedMissing((d) => [...d, firstMissing.path])}
            >
              Later
            </button>
          </div>
        </div>
      )}

      {/* Add-note panel */}
      {noteOpen && (
        <form className="note-panel" onSubmit={submitNote}>
          <input
            className="hud-input"
            placeholder="Note title"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            required
            aria-label="Note title"
          />
          <textarea
            className="hud-input note-text"
            placeholder="Write the note… it is saved to vault/notes and indexed instantly."
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            required
            rows={3}
            aria-label="Note text"
          />
          <div className="note-panel-actions">
            <button type="button" className="hud-btn" onClick={() => setNoteOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="primary-btn" disabled={savingNote}>
              {savingNote ? "Saving…" : "Save to vault"}
            </button>
          </div>
        </form>
      )}

      {/* Left HUD stack: legend + single label chip (never floating tags) */}
      <div className="hud-left-stack">
      <div className="hud hud-legend" aria-label="Legend">
        <span><i className="dot" style={{ background: "#ffe9a8", boxShadow: "0 0 7px #f59e0b" }} /> brain core</span>
        <span><i className="dot" style={{ background: "#22d3ee" }} /> notes</span>
        <span><i className="dot" style={{ background: "#a78bfa" }} /> documents</span>
        <span><i className="dot" style={{ background: "#34d399" }} /> downloads</span>
        <span><i className="dot" style={{ background: "#fbbf24" }} /> inbox</span>
        <span className="legend-line faint" /> all links
        <span className="legend-line hop1" /> 1 hop
        <span className="legend-line hop2" /> 2 hops
        {isMobile && <span className="legend-mode">2D · battery saver</span>}
      </div>

      <div className="hud hud-active" aria-live="polite">
        {activeNode ? (
          <>
            <span className="hud-active-title">{activeNode.title}</span>
            <span className="hud-active-meta">
              {hop1Count} direct · {hop2Count} nearby
            </span>
          </>
        ) : (
          <span className="hud-active-hint">
            {isMobile ? "Drag to rotate · tap a planet" : "Planets revolve around your core — click one to explore"}
          </span>
        )}
      </div>
      </div>

      {/* Drawer / bottom sheet */}
      <Drawer
        mode={drawerMode}
        node={drawerMode === "node" && selectedId ? (byId.get(selectedId) ?? null) : null}
        hop1={drawerHop1}
        hop2={drawerHop2}
        answer={answer}
        asking={asking}
        askError={askError}
        onClose={() => {
          setDrawerMode(null);
          if (selectedId) setSelectedId(null);
        }}
        onSelectNode={selectNode}
        onDecideMissing={(path, decision) => void decideMissing(path, decision)}
        onAskAbout={(node) => {
          const q = `Summarize the document "${node.title}" (${node.path}) using only that document.`;
          setQuestion(q);
          void askQuestion(q);
        }}
      />

      {/* Ask bar */}
      <form className="ask-bar" onSubmit={submitAsk}>
        <input
          className="ask-input"
          type="text"
          placeholder="Ask your brain… e.g. When was the budget approved?"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          aria-label="Ask a question"
        />
        <label className="ask-toggle" title="Use the local AI (Ollama). Off shows exact passages only — faster.">
          <input
            type="checkbox"
            checked={useLlm}
            onChange={(e) => setUseLlm(e.target.checked)}
          />
          AI
        </label>
        <button type="submit" className="primary-btn" disabled={asking || !question.trim()}>
          {asking ? "Thinking…" : "Ask"}
        </button>
      </form>

      {/* Empty / error states */}
      {graph && nodes.length === 0 && drawerMode === null && (
        <div className="center-card">
          <h2>Your brain is empty — for now</h2>
          <p>Add a note, upload a document, or drop files into <code>vault/inbox</code> and press ⟳.</p>
          <button className="primary-btn" onClick={() => setNoteOpen(true)}>
            + Add your first note
          </button>
        </div>
      )}
      {!graph && (
        <div className="center-card">
          <h2>Couldn’t load the brain</h2>
          <p>{initialError ?? "The Python engine did not return graph data."}</p>
          <button className="primary-btn" onClick={() => void refresh()}>
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div className="notice" role="status">
          {notice}
          <button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
    </main>
  );
}
