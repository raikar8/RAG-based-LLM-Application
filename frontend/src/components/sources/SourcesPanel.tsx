"use client";

import { useRef, useState } from "react";
import {
  CircleCheck, CircleX, FileText, Hash, Link2, Lock, MessageSquare, Plus, RefreshCw, RotateCw, ShieldAlert,
  Trash2, Type, Upload,
} from "lucide-react";
import { api, errMsg, Source } from "@/lib/api";
import { isProcessing, STAGE_LABEL } from "@/lib/harness";
import { Badge, Button, cn, fmtMs, Modal, Progress, Segmented, Spinner } from "@/components/ui";

function StageStepper({ s }: { s: Source }) {
  const stages = s.stages.filter((x) => x !== "queued" && x !== "ready");
  const idx = stages.indexOf(s.status);
  return (
    <div className="mt-2">
      <div className="flex gap-0.5">
        {stages.map((st, i) => (
          <div key={st} title={STAGE_LABEL[st]} className={cn("h-1 flex-1 rounded-full",
            i < idx ? "bg-accent" : i === idx ? "gw-shimmer bg-accent/60" : "bg-surface-3")} />
        ))}
      </div>
      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted">
        <Spinner className="size-3" />{STAGE_LABEL[s.status] ?? s.status}
        {s.version > 1 && s.active_version > 0 && <span className="text-faint">· v{s.active_version} still serving</span>}
      </div>
    </div>
  );
}

export function SourcesPanel({
  notebookId, sources, selected, setSelected, onChanged, onOpen, onAsk,
}: {
  notebookId: string; sources: Source[]; selected: Set<string>; setSelected: (s: Set<string>) => void;
  onChanged: () => void; onOpen: (s: Source) => void; onAsk: (q: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState<Source | null>(null);
  const searchable = sources.filter((s) => s.searchable);
  const allOn = searchable.length > 0 && searchable.every((s) => selected.has(s.id));

  const toggle = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id); else n.add(id);
    setSelected(n);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <div className="font-semibold">Sources</div>
        <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>Add</Button>
      </div>
      {searchable.length > 0 && (
        <label className="mx-4 mb-1 flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-[12.5px] text-muted hover:bg-surface-2">
          Select all sources
          <input type="checkbox" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(searchable.map((s) => s.id)))} className="size-4 accent-[var(--accent)]" />
        </label>
      )}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 pb-4">
        {sources.length === 0 && (
          <button onClick={() => setAdding(true)} className="mt-2 flex w-full cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line px-4 py-8 text-center text-muted hover:border-accent hover:text-accent">
            <Upload className="size-5" />
            <span className="text-[13px] font-medium">Add your first source</span>
            <span className="text-[11.5px]">PDF, Markdown, HTML, DOCX, arXiv or pasted text</span>
          </button>
        )}
        {sources.map((s) => (
          <div key={s.id} className={cn("group rounded-xl border px-3 py-2.5 transition-colors",
            selected.has(s.id) && s.searchable ? "border-accent/40 bg-accent-soft/30" : "border-line bg-surface hover:bg-surface-2")}>
            <div className="flex items-start gap-2.5">
              <FileText className={cn("mt-0.5 size-4 shrink-0", s.status === "failed" ? "text-danger" : "text-muted")} />
              <button onClick={() => setDetail(s)} className="min-w-0 flex-1 cursor-pointer text-left">
                <div className="line-clamp-2 text-[13px] font-medium leading-snug">{s.title}</div>
                {s.status === "ready" && (
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                    {s.page_count > 0 && <span>{s.page_count} pp</span>}<span>· {s.chunk_count} chunks</span>
                    {s.meta?.year ? <span>· {s.meta.year}</span> : null}
                    {s.quarantined?.length > 0 && <Badge tone="danger" title="Chunks blocked by the ingestion injection scan"><ShieldAlert className="size-3" />{s.quarantined.length}</Badge>}
                    {s.pii_redactions > 0 && <Badge tone="warn" title="PII entities redacted at ingestion"><Lock className="size-3" />{s.pii_redactions}</Badge>}
                  </div>
                )}
              </button>
              {s.searchable && (
                <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Use ${s.title}`}
                  className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--accent)]" />
              )}
            </div>
            {isProcessing(s) && <StageStepper s={s} />}
            {s.status === "failed" && (
              <div className="mt-2 rounded-lg bg-danger-soft p-2 text-[11.5px] text-danger">
                <div className="line-clamp-3">{s.error || "Ingestion failed"}</div>
                <button onClick={() => api.retrySource(s.id).then(onChanged)} className="mt-1 flex cursor-pointer items-center gap-1 font-medium underline"><RefreshCw className="size-3" />Retry</button>
              </div>
            )}
          </div>
        ))}
      </div>
      <AddSourceModal open={adding} onClose={() => setAdding(false)} notebookId={notebookId} onAdded={onChanged} />
      <SourceDetailModal source={detail ? sources.find((x) => x.id === detail.id) ?? detail : null} onClose={() => setDetail(null)}
        onChanged={onChanged} onOpen={onOpen} onAsk={(q) => { setDetail(null); onAsk(q); }} />
    </div>
  );
}

function AddSourceModal({ open, onClose, notebookId, onAdded }: { open: boolean; onClose: () => void; notebookId: string; onAdded: () => void }) {
  const [tab, setTab] = useState<"file" | "arxiv" | "text">("file");
  const [files, setFiles] = useState<File[]>([]);
  const [arxiv, setArxiv] = useState("");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "danger" | "neutral"; text: string } | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => { setFiles([]); setArxiv(""); setTitle(""); setText(""); setMsg(null); };
  const close = () => { reset(); onClose(); };

  const submit = async () => {
    setBusy(true); setMsg(null);
    try {
      const notes: string[] = [];
      if (tab === "file") for (const f of files) { const r = await api.uploadSource(notebookId, f); if (r.message) notes.push(`${f.name}: ${r.message}`); }
      if (tab === "arxiv") { const r = await api.addArxiv(notebookId, arxiv.trim()); if (r.message) notes.push(r.message); }
      if (tab === "text") { const r = await api.addText(notebookId, title.trim(), text); if (r.message) notes.push(r.message); }
      onAdded();
      if (notes.length) setMsg({ tone: "neutral", text: notes.join(" ") }); else close();
    } catch (e) { setMsg({ tone: "danger", text: errMsg(e) }); } finally { setBusy(false); }
  };

  const valid = tab === "file" ? files.length > 0 : tab === "arxiv" ? /^\d{4}\.\d{4,5}(v\d+)?$/.test(arxiv.trim()) : title.trim() && text.trim().length >= 20;

  return (
    <Modal open={open} onClose={close} title="Add sources" wide footer={<>
      <Button variant="ghost" onClick={close}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={!valid} onClick={submit}>Add to notebook</Button></>}>
      <Segmented value={tab} onChange={(v) => { setTab(v); setMsg(null); }} options={[
        { value: "file", label: <span className="flex items-center gap-1.5"><Upload className="size-3.5" />Upload</span> },
        { value: "arxiv", label: <span className="flex items-center gap-1.5"><Link2 className="size-3.5" />arXiv</span> },
        { value: "text", label: <span className="flex items-center gap-1.5"><Type className="size-3.5" />Paste text</span> },
      ]} />
      <div className="mt-4">
        {tab === "file" && (
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); setFiles([...files, ...Array.from(e.dataTransfer.files)]); }}
            onClick={() => input.current?.click()}
            className={cn("flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors",
              drag ? "border-accent bg-accent-soft/40" : "border-line hover:border-accent/60")}>
            <Upload className="mb-2 size-6 text-accent" />
            <div className="text-sm font-medium">Drop files here or click to browse</div>
            <div className="mt-1 text-[12px] text-muted">PDF, Markdown, TXT, HTML, DOCX · up to 50 MB each</div>
            <input ref={input} type="file" multiple hidden accept=".pdf,.md,.markdown,.txt,.html,.htm,.docx"
              onChange={(e) => setFiles([...files, ...Array.from(e.target.files || [])])} />
          </div>
        )}
        {tab === "file" && files.length > 0 && (
          <ul className="mt-3 space-y-1">{files.map((f, i) => (
            <li key={i} className="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-1.5 text-[12.5px]">
              <span className="truncate">{f.name}</span><span className="text-muted">{(f.size / 1e6).toFixed(1)} MB</span>
            </li>))}
          </ul>
        )}
        {tab === "arxiv" && (
          <div>
            <label className="text-[13px] font-medium">arXiv id</label>
            <input value={arxiv} onChange={(e) => setArxiv(e.target.value)} placeholder="e.g. 2312.00752" autoFocus
              className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3 py-2 font-mono text-sm outline-none focus:border-accent" />
            <p className="mt-2 text-[12px] text-muted">The backend downloads the PDF from arxiv.org. This is the only step that reaches the internet; parsing, embedding and answering all stay local.</p>
          </div>
        )}
        {tab === "text" && (
          <div className="space-y-3">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title"
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent" />
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={9} placeholder="Paste notes, an article, meeting minutes… (Markdown supported)"
              className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent" />
          </div>
        )}
        <div className="mt-4 rounded-xl bg-surface-2 p-3 text-[12px] leading-relaxed text-muted">
          <span className="font-medium text-ink">What happens next:</span> the file is fingerprinted (identical uploads are skipped), parsed with Docling,
          split into heading-aware chunks, scanned for prompt injections and PII, embedded (dense + BM25), and indexed <em>invisibly</em>.
          It becomes searchable only when complete. Existing sources are never re-processed.
        </div>
        {msg && <div className={cn("mt-3 rounded-lg p-2.5 text-[12.5px]", msg.tone === "danger" ? "bg-danger-soft text-danger" : "bg-surface-2 text-muted")}>{msg.text}</div>}
      </div>
    </Modal>
  );
}

function SourceDetailModal({ source, onClose, onChanged, onOpen, onAsk }: { source: Source | null; onClose: () => void; onChanged: () => void; onOpen: (s: Source) => void; onAsk: (q: string) => void }) {
  const replaceInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!source) return null;
  const t = source.meta?.timings || {};
  const stageOrder = ["parsing", "chunking", "scanning", "embedding", "indexing", "guiding"];
  const totalStages = stageOrder.reduce((a, k) => a + (t[k] || 0), 0) || 1;

  const del = async () => {
    if (!confirm(`Remove "${source.title}" from this notebook? Its chunks are deleted from the index.`)) return;
    setBusy(true); await api.deleteSource(source.id); setBusy(false); onChanged(); onClose();
  };

  return (
    <Modal open onClose={onClose} wide title={<span className="line-clamp-1">{source.title}</span>} footer={<>
      <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={del} loading={busy} className="mr-auto text-danger hover:bg-danger-soft hover:text-danger">Remove</Button>
      <input ref={replaceInput} type="file" hidden accept=".pdf,.md,.txt,.html,.docx" onChange={async (e) => {
        const f = e.target.files?.[0]; if (!f) return; setBusy(true); await api.replaceSource(source.id, f); setBusy(false); onChanged();
      }} />
      <Button icon={<RotateCw className="size-4" />} disabled={isProcessing(source)} title="Re-run ingestion on the same file as a new version; the current version keeps answering until it's done"
        onClick={async () => { setBusy(true); try { await api.reprocessSource(source.id); onChanged(); } finally { setBusy(false); } }}>Re-process</Button>
      <Button icon={<RefreshCw className="size-4" />} onClick={() => replaceInput.current?.click()} disabled={isProcessing(source)}>Replace file</Button>
      <Button variant="primary" icon={<FileText className="size-4" />} onClick={() => onOpen(source)} disabled={!source.searchable}>Open source</Button>
    </>}>
      <div className="space-y-5">
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={source.status === "ready" ? "ok" : source.status === "failed" ? "danger" : "accent"}>
            {source.status === "ready" ? <CircleCheck className="size-3" /> : source.status === "failed" ? <CircleX className="size-3" /> : <Spinner className="size-3" />}
            {STAGE_LABEL[source.status]}
          </Badge>
          <Badge>v{source.version}{source.active_version && source.active_version !== source.version ? ` (serving v${source.active_version})` : ""}</Badge>
          <Badge>{source.kind}</Badge>
          {source.meta?.arxiv_id && <Badge><Hash className="size-3" />arXiv {String(source.meta.arxiv_id)}</Badge>}
          {source.meta?.license && <Badge title="License recorded in data/corpus.yaml">{String(source.meta.license)}</Badge>}
          {source.page_count > 0 && <Badge>{source.page_count} pages</Badge>}
          {source.chunk_count > 0 && <Badge>{source.chunk_count} chunks</Badge>}
        </div>

        {isProcessing(source) && <Progress value={source.progress} />}

        {source.guide ? (
          <section>
            <h3 className="mb-1.5 text-[13px] font-semibold">Source guide</h3>
            <p className="text-[13.5px] leading-relaxed">{source.guide.summary}</p>
            {source.guide.topics?.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{source.guide.topics.map((tp) => <Badge key={tp} tone="accent">{tp}</Badge>)}</div>}
            {source.guide.questions?.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {source.guide.questions.map((q) => (
                  <button key={q} onClick={() => onAsk(q)} className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-left text-[13px] hover:border-accent hover:bg-accent-soft/40">
                    <MessageSquare className="size-3.5 shrink-0 text-accent" />{q}
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : source.status === "ready" ? <p className="text-[13px] text-muted">No guide was generated for this source.</p> : null}

        {Object.keys(t).length > 0 && (
          <section>
            <h3 className="mb-2 text-[13px] font-semibold">Ingestion timeline <span className="font-normal text-muted">· total {fmtMs((t.total || totalStages) * 1000)}</span></h3>
            <div className="flex h-6 overflow-hidden rounded-lg">
              {stageOrder.filter((k) => t[k]).map((k, i) => (
                <div key={k} title={`${STAGE_LABEL[k]}: ${t[k]}s`} style={{ width: `${(t[k] / totalStages) * 100}%`, opacity: 1 - i * 0.12 }}
                  className="flex items-center justify-center overflow-hidden whitespace-nowrap bg-accent text-[10px] font-medium text-accent-text">{(t[k] / totalStages) > 0.12 ? STAGE_LABEL[k] : ""}</div>
              ))}
            </div>
            <div className="mt-1.5 grid grid-cols-3 gap-x-4 gap-y-0.5 text-[11.5px] text-muted sm:grid-cols-6">
              {stageOrder.map((k) => <div key={k}><span className="text-ink">{t[k] != null ? `${t[k]}s` : "—"}</span> {STAGE_LABEL[k].toLowerCase()}</div>)}
            </div>
          </section>
        )}

        <section className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-line p-3">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold"><ShieldAlert className="size-4 text-danger" />Quarantined chunks</div>
            <p className="mt-1 text-[12px] text-muted">Chunks the injection classifier flagged at ingestion. They are never indexed, so they can&apos;t reach the model.</p>
            {source.quarantined?.length ? source.quarantined.map((q, i) => (
              <div key={i} className="mt-2 rounded-lg bg-danger-soft/60 p-2 text-[11.5px]">
                <div className="text-muted">p.{q.page ?? "?"} · score {q.score}</div><div className="line-clamp-3">{q.preview}</div>
              </div>
            )) : <div className="mt-2 text-[12px] text-ok">None. Clean document.</div>}
          </div>
          <div className="rounded-xl border border-line p-3">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold"><Lock className="size-4 text-warn" />PII redaction</div>
            <p className="mt-1 text-[12px] text-muted">Contact and financial identifiers (emails, phone numbers, card numbers…) are masked before embedding. Author names are kept by policy.</p>
            <div className="mt-2 text-2xl font-semibold tabular-nums">{source.pii_redactions}</div>
            <div className="text-[11.5px] text-muted">entities redacted</div>
          </div>
        </section>
        {source.error && <div className="rounded-lg bg-danger-soft p-3 text-[12px] text-danger">{source.error}</div>}
      </div>
    </Modal>
  );
}
