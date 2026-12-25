"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft, MessageSquare, PanelRightClose, PanelRightOpen, Plus, RefreshCw, Sparkles, Trash2, Workflow,
} from "lucide-react";
import { api, Citation, Conversation, errMsg, Notebook, Source, StepEvent, streamSSE } from "@/lib/api";
import { isProcessing, NODE_SHORT } from "@/lib/harness";
import { Button, Card, cn, Spinner } from "@/components/ui";
import { SourcesPanel } from "@/components/sources/SourcesPanel";
import { Composer } from "@/components/chat/Composer";
import { AssistantMessage, ChatItem, UserBubble } from "@/components/chat/MessageView";
import { HarnessInspector } from "@/components/harness/HarnessInspector";
import { SourceViewer, ViewerTarget } from "@/components/SourceViewer";
import type { Overrides } from "@/components/harness/HarnessSettings";

export function NotebookWorkspace() {
  const { id } = useParams<{ id: string }>();
  const [nb, setNb] = useState<Notebook | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [sources, setSources] = useState<Source[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const known = useRef<Set<string>>(new Set());
  const [convos, setConvos] = useState<Conversation[]>([]);
  const [convoId, setConvoId] = useState<string | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [overview, setOverview] = useState<{ text: string | null; stale: boolean; loading: boolean }>({ text: null, stale: false, loading: false });
  const [preset, setPreset] = useState("full");
  const [overrides, setOverrides] = useState<Overrides>({});
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [liveSteps, setLiveSteps] = useState<StepEvent[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [showInspector, setShowInspector] = useState(true);
  const [viewer, setViewer] = useState<ViewerTarget | null>(null);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  // ---------------------------------------------------------------- data loading
  const loadSources = useCallback(async () => {
    const n = await api.notebook(id);
    setNb(n);
    const list = n.sources || [];
    setSources(list);
    // Newly searchable sources join the selection automatically (like a ticked checkbox in NotebookLM).
    // Computed outside the state updater: React may run updaters twice in development.
    const fresh = list.filter((s) => s.searchable && !known.current.has(s.id)).map((s) => s.id);
    fresh.forEach((sid) => known.current.add(sid));
    const searchableIds = new Set(list.filter((s) => s.searchable).map((s) => s.id));
    setSelected((prev) => {
      const next = new Set([...prev].filter((sid) => searchableIds.has(sid)));
      fresh.forEach((sid) => next.add(sid));
      return next;
    });
  }, [id]);

  const load = useCallback(() => { loadSources().then(() => setLoadErr("")).catch((e) => setLoadErr(errMsg(e))); }, [loadSources]);
  useEffect(() => { load(); }, [load]);
  const processing = sources.some(isProcessing);
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [processing, load]);

  const readyKey = sources.filter((s) => s.searchable).map((s) => `${s.id}:${s.active_version}`).join("|");
  useEffect(() => {
    api.overview(id).then((o) => setOverview({ text: o.overview, stale: o.stale, loading: false })).catch(() => {});
  }, [id, readyKey]);

  useEffect(() => {
    api.conversations(id).then((c) => { setConvos(c); if (c.length && !convoId) setConvoId(c[0].id); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!convoId) { setItems([]); return; }
    if (busy) return;
    api.conversation(convoId).then((c) => {
      setItems((c.messages || []).map((m) => m.role === "user"
        ? { kind: "user", id: m.id, text: m.content }
        : { kind: "assistant", id: m.id, message: m }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convoId]);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [items]);

  // ---------------------------------------------------------------- asking
  const ask = async (question: string) => {
    let cid = convoId;
    if (!cid) {
      const c = await api.createConversation(id);
      cid = c.id; setConvoId(c.id); setConvos((x) => [c, ...x]);
    }
    const tempId = `live-${Date.now()}`;
    setItems((x) => [...x, { kind: "user", id: `${tempId}-u`, text: question },
      { kind: "assistant", id: tempId, live: { text: "", streaming: true } }]);
    setBusy(true); setLiveSteps([]); setRunning(null); setInspectId(tempId); setShowInspector(true);
    type Live = NonNullable<Extract<ChatItem, { kind: "assistant" }>["live"]>;
    const patch = (fn: (l: Live) => Partial<Live>) =>
      setItems((x) => x.map((it) => it.id === tempId && it.kind === "assistant" && it.live ? { ...it, live: { ...it.live, ...fn(it.live) } } : it));
    abort.current = new AbortController();
    const allSelected = sources.filter((s) => s.searchable).every((s) => selected.has(s.id));
    try {
      await streamSSE(`/api/conversations/${cid}/ask`, {
        question, preset, config: overrides, source_ids: allSelected ? null : Array.from(selected),
      }, {
        onStep: (s) => {
          if (s.status === "start") { setRunning(s.node); patch(() => ({ stepLabel: NODE_SHORT[s.node] ?? s.label })); }
          else { setLiveSteps((x) => [...x, s]); setRunning(null); }
        },
        onToken: (t) => patch((l) => ({ text: l.text + t })),
        onReset: () => patch(() => ({ text: "" })),
        onFinal: (r) => { patch(() => ({ text: r.answer, result: r, streaming: false })); },
        onError: (m) => patch(() => ({ error: m, streaming: false })),
      }, abort.current.signal);
    } catch (e) {
      if ((e as { name?: string } | null)?.name !== "AbortError") patch(() => ({ error: errMsg(e), streaming: false }));
      else patch(() => ({ streaming: false, error: "Stopped." }));
    } finally {
      setBusy(false); setRunning(null);
      api.conversations(id).then(setConvos);
    }
  };

  // ---------------------------------------------------------------- derived
  const searchable = sources.filter((s) => s.searchable);
  const suggestions = useMemo(() => sources.filter((s) => s.guide?.questions?.length && selected.has(s.id))
    .map((s) => s.guide!.questions[0]).slice(0, 6), [sources, selected]);

  const inspected = items.find((i) => i.id === inspectId);
  const inspectorSteps = inspected?.kind === "assistant"
    ? (inspected.live ? (inspected.live.streaming ? liveSteps : inspected.live.result?.trace ?? liveSteps) : inspected.message?.trace ?? [])
    : [];

  const openCitation = (c: Citation) => {
    const s = sources.find((x) => x.id === c.source_id);
    if (s) setViewer({ source: s, page: c.page_start, citation: c });
  };

  const genOverview = async () => {
    setOverview((o) => ({ ...o, loading: true }));
    try { const r = await api.refreshOverview(id); setOverview({ text: r.overview, stale: false, loading: false }); }
    catch { setOverview((o) => ({ ...o, loading: false })); }
  };

  if (!nb) return (
    <div className="grid h-full place-items-center">
      {loadErr ? (
        <div className="max-w-md text-center">
          <p className="text-[14px] font-medium">Could not load this notebook</p>
          <p className="mt-1 text-[12.5px] text-muted">{loadErr}. Is the API running?</p>
          <Button className="mt-3" size="sm" onClick={() => { setLoadErr(""); load(); }}>Retry</Button>
        </div>
      ) : <Spinner className="size-6" />}
    </div>
  );

  return (
    <div className={cn("grid h-[calc(100vh-53px)] grid-cols-1", showInspector ? "lg:grid-cols-[280px_1fr_360px] 2xl:grid-cols-[320px_1fr_440px]" : "lg:grid-cols-[280px_1fr] 2xl:grid-cols-[320px_1fr]")}>
      {/* Sources */}
      <aside className="hidden min-h-0 border-r border-line bg-surface/60 lg:block">
        <SourcesPanel notebookId={id} sources={sources} selected={selected} setSelected={setSelected} onChanged={loadSources}
          onOpen={(s) => setViewer({ source: s })} onAsk={(q) => ask(q)} />
      </aside>

      {/* Chat */}
      <section className="flex min-h-0 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <Link href="/" className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink lg:hidden"><ChevronLeft className="size-4" /></Link>
          <span className="text-xl">{nb.emoji}</span>
          <div className="min-w-0">
            <div className="truncate font-semibold leading-tight">{nb.name}</div>
            <div className="text-[11.5px] text-muted">{searchable.length} searchable source{searchable.length === 1 ? "" : "s"}{processing ? " · processing…" : ""}</div>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            {convos.length > 0 && (
              <select value={convoId ?? ""} onChange={(e) => setConvoId(e.target.value || null)}
                className="max-w-[220px] cursor-pointer truncate rounded-lg border border-line bg-surface px-2 py-1.5 text-[12.5px] outline-none">
                {convos.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            )}
            <Button size="sm" variant="ghost" className="whitespace-nowrap" icon={<Plus className="size-3.5" />} onClick={() => { setConvoId(null); setItems([]); setInspectId(null); }} disabled={busy}>New chat</Button>
            {convoId && <Button size="icon" variant="ghost" aria-label="Delete conversation" disabled={busy}
              onClick={async () => { if (!confirm("Delete this conversation?")) return; await api.deleteConversation(convoId); const c = await api.conversations(id); setConvos(c); setConvoId(c[0]?.id ?? null); }}>
              <Trash2 className="size-3.5" /></Button>}
            <Button size="icon" variant="ghost" aria-label="Toggle harness inspector" onClick={() => setShowInspector(!showInspector)} className="hidden lg:inline-flex">
              {showInspector ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-7 px-5 py-6">
            {items.length === 0 && (
              <div className="space-y-5">
                <Card className="p-5">
                  <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Sparkles className="size-4 text-accent" />Notebook overview</div>
                  {overview.text ? (
                    <>
                      <p className="text-[14px] leading-relaxed">{overview.text}</p>
                      {overview.stale && (
                        <div className="mt-3 flex items-center gap-2 text-[12px] text-warn">
                          Sources changed since this overview was written.
                          <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} loading={overview.loading} onClick={genOverview}>Refresh</Button>
                        </div>
                      )}
                    </>
                  ) : searchable.some((s) => s.guide) ? (
                    <div className="flex items-center justify-between gap-3 text-[13px] text-muted">
                      A short synthesis of how your sources relate, written from each source&apos;s guide.
                      <Button size="sm" variant="primary" loading={overview.loading} onClick={genOverview}>Generate</Button>
                    </div>
                  ) : (
                    <div className="text-[13px] text-muted">{processing ? "Your sources are being processed. The overview becomes available once they're ready." : "Add sources to get an overview."}</div>
                  )}
                </Card>
                {suggestions.length > 0 && (
                  <div>
                    <div className="mb-2 text-[12px] font-medium text-muted">Suggested questions</div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {suggestions.map((q) => (
                        <button key={q} onClick={() => ask(q)} disabled={busy}
                          className="flex cursor-pointer items-start gap-2 rounded-xl border border-line bg-surface p-3 text-left text-[13px] leading-snug transition-colors hover:border-accent hover:bg-accent-soft/30">
                          <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-accent" />{q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-start gap-2 rounded-xl border border-dashed border-line p-3 text-[12px] text-muted">
                  <Workflow className="mt-0.5 size-4 shrink-0 text-accent" />
                  <p>Every answer is produced by a visible harness. Watch it run in the panel on the right, or switch presets (e.g. <span className="font-medium text-ink">Naive RAG</span>) to see what each layer adds.</p>
                </div>
              </div>
            )}
            {items.map((it) => it.kind === "user"
              ? <UserBubble key={it.id} text={it.text} />
              : <AssistantMessage key={it.id} item={it} onOpen={openCitation} inspecting={inspectId === it.id && showInspector}
                  onInspect={() => { setInspectId(it.id); setShowInspector(true); }} />)}
            <div ref={bottom} />
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl px-5 pb-5">
          <Composer onSend={ask} onStop={() => abort.current?.abort()} busy={busy} disabled={searchable.length === 0}
            selectedCount={selected.size} totalCount={searchable.length} preset={preset} setPreset={setPreset}
            overrides={overrides} setOverrides={setOverrides} value={draft} setValue={setDraft} />
          <div className="mt-1.5 text-center text-[11px] text-faint">Answers come only from your selected sources and are checked before you see them. Verify important claims via the citations.</div>
        </div>
      </section>

      {/* Harness inspector */}
      {showInspector && (
        <aside className="hidden min-h-0 flex-col border-l border-line bg-surface/60 lg:flex">
          <div className="flex items-center gap-2 border-b border-line px-4 py-3">
            <Workflow className="size-4 text-accent" />
            <div className="font-semibold">Harness inspector</div>
            {busy && <span className="ml-auto flex items-center gap-1.5 text-[11.5px] text-accent"><span className="gw-running size-1.5 rounded-full bg-accent" />live</span>}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <HarnessInspector steps={inspectorSteps} running={inspected?.kind === "assistant" && inspected.live?.streaming ? running : null} live={busy} />
          </div>
        </aside>
      )}

      <SourceViewer target={viewer} onClose={() => setViewer(null)} />
    </div>
  );
}
