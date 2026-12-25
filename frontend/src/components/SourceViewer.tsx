"use client";

import { useEffect, useState } from "react";
import { ExternalLink, FileText, Quote } from "lucide-react";
import { api, Citation, Source } from "@/lib/api";
import { Badge, Modal, Segmented, Spinner } from "./ui";

export type ViewerTarget = { source: Pick<Source, "id" | "title" | "kind">; page?: number | null; citation?: Citation | null };

export function SourceViewer({ target, onClose }: { target: ViewerTarget | null; onClose: () => void }) {
  type Chunks = Awaited<ReturnType<typeof api.sourceChunks>>;
  // State is keyed by source id, so opening another source never shows the previous one's tab or chunks.
  const sid = target?.source.id;
  const [tabState, setTabState] = useState<{ id: string; tab: "pdf" | "chunks" } | null>(null);
  const [chunkState, setChunkState] = useState<{ id: string; chunks: Chunks } | null>(null);
  const tab = tabState && tabState.id === sid ? tabState.tab : target?.source.kind === "pdf" ? "pdf" : "chunks";
  const setTab = (t: "pdf" | "chunks") => { if (sid) setTabState({ id: sid, tab: t }); };
  const chunks = chunkState && chunkState.id === sid ? chunkState.chunks : null;

  useEffect(() => {
    if (!sid) return;
    api.sourceChunks(sid).then((c) => setChunkState({ id: sid, chunks: c })).catch(() => setChunkState({ id: sid, chunks: [] }));
  }, [sid]);

  useEffect(() => {
    if (tab === "chunks" && target?.citation && chunks) {
      const el = document.getElementById(`chunk-${target.citation.chunk_id}`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [tab, chunks, target]);

  if (!target) return null;
  const { source, page, citation } = target;

  return (
    <Modal open onClose={onClose} wide="xl" title={
      <div className="flex items-center gap-2">
        <FileText className="size-4 text-accent" />
        <span className="truncate">{source.title}</span>
        {page ? <Badge tone="accent">page {page}</Badge> : null}
      </div>
    }>
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <Segmented value={tab} onChange={setTab} size="sm" options={[
              ...(source.kind === "pdf" ? [{ value: "pdf" as const, label: "Original PDF" }] : []),
              { value: "chunks" as const, label: "Indexed chunks" },
            ]} />
            <a href={api.sourceFileUrl(source.id, page)} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[12px] text-accent hover:underline">
              Open in new tab <ExternalLink className="size-3" />
            </a>
          </div>
          {tab === "pdf" ? (
            <iframe key={`${source.id}-${page}`} src={api.sourceFileUrl(source.id, page)} title={source.title}
              className="h-[68vh] w-full rounded-lg border border-line bg-white" />
          ) : (
            <div className="h-[68vh] space-y-2 overflow-y-auto pr-1">
              {chunks === null ? <Spinner /> : chunks.map((c) => {
                const hit = citation?.chunk_id === c.id;
                return (
                  <div key={c.id} id={`chunk-${c.id}`} className={`rounded-lg border p-3 text-[12.5px] leading-relaxed ${hit ? "border-accent bg-accent-soft/60" : "border-line"}`}>
                    <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      <span className="font-mono">#{c.chunk_index}</span>
                      {c.headings?.length > 0 && <span>{c.headings.join(" › ")}</span>}
                      {c.page_start && <span>· p.{c.page_start}</span>}
                      <span>· {c.token_count} tokens</span>
                      {c.section_kind !== "body" && <Badge>{c.section_kind}</Badge>}
                      {hit && <Badge tone="accent">cited</Badge>}
                    </div>
                    <div className="whitespace-pre-wrap">{c.text}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <aside className="space-y-3">
          {citation ? (
            <div className="rounded-xl border border-accent/40 bg-accent-soft/40 p-4">
              <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-accent"><Quote className="size-3.5" /> Cited passage</div>
              <div className="text-[11.5px] text-muted">{citation.headings?.join(" › ")}{citation.page_start ? ` · p.${citation.page_start}` : ""}</div>
              <div className="mt-2 max-h-[52vh] overflow-y-auto whitespace-pre-wrap text-[12.5px] leading-relaxed">{citation.text}</div>
              {citation.rerank_score != null && <div className="mt-3 text-[11px] text-muted">Reranker relevance: <span className="font-mono">{citation.rerank_score.toFixed(3)}</span></div>}
            </div>
          ) : (
            <div className="rounded-xl border border-line p-4 text-[12.5px] text-muted">Browse the original document or the exact chunks that were indexed for retrieval.</div>
          )}
          <div className="rounded-xl border border-line p-4 text-[12px] text-muted">
            The PDF viewer jumps to the cited page. The <span className="font-medium text-ink">Indexed chunks</span> tab shows exactly what the retriever searched, with each chunk&apos;s heading breadcrumb and token count.
          </div>
        </aside>
      </div>
    </Modal>
  );
}
