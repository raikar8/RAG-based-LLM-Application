"use client";

import { useEffect, useState } from "react";
import { Network, Search } from "lucide-react";
import { api, Json } from "@/lib/api";
import { Badge, Button, Card, Segmented, Spinner } from "@/components/ui";
import { E2EReport, GlobalReport, RetrievalReport } from "@/components/evals/Reports";

/* eslint-disable @typescript-eslint/no-explicit-any */

const API_DOWN = "The API isn't reachable. Start it (port 8010) to load live data.";

/** Explore the GraphRAG index: stats, the most-connected entities, communities, and what a question matches. */
export function GraphWidget() {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("How does FlashAttention relate to the Transformer and multi-head attention?");
  const [busy, setBusy] = useState(false);
  const load = (query?: string) => {
    setBusy(true);
    api.graph(query).then((d) => { setData(d); setErr(""); }).catch(() => setErr(API_DOWN)).finally(() => setBusy(false));
  };
  useEffect(() => { api.graph().then((d) => { setData(d); setErr(""); }).catch(() => setErr(API_DOWN)); }, []);
  if (err) return <p className="text-[13px] text-muted">{err}</p>;
  if (!data) return <div className="grid h-40 place-items-center"><Spinner className="size-5" /></div>;
  if (!data.built) return <p className="text-[13px] text-muted">No graph index yet. Build it with <code className="font-mono">groundwork graph build</code> (one LLM call per chunk; a few hours on a CPU).</p>;
  const s = data.stats;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[["Entities", s.entities], ["Relations", s.relations], ["Communities", s.communities], ["Chunks read", s.chunks_extracted]].map(([l, v]) => (
          <div key={l as string} className="rounded-lg border border-line px-3 py-2"><div className="text-[11px] text-faint">{l}</div><div className="font-mono text-lg">{(v as number)?.toLocaleString()}</div></div>
        ))}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); load(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-[13px]" placeholder="Ask a question to see which entities it matches" />
        <Button type="submit" disabled={busy}>{busy ? <Spinner className="size-4" /> : <Search className="size-4" />}Match</Button>
      </form>
      {data.match && (
        data.match.length === 0
          ? <p className="text-[12.5px] text-muted">No graph entity is named in this question, so local search falls back to plain hybrid retrieval.</p>
          : <div className="grid gap-3 md:grid-cols-2">
            {data.match.map((m: any) => (
              <Card key={m.label} className="p-3">
                <div className="mb-1 flex items-center gap-2"><Network className="size-4 text-accent" /><span className="font-medium">{m.label}</span>{m.type && <Badge tone="neutral">{m.type}</Badge>}</div>
                <p className="mb-2 text-[12px] text-muted">{m.description}</p>
                <div className="mb-1 text-[11px] text-faint">Mentioned in {m.chunks} chunks · {m.papers.length} paper{m.papers.length === 1 ? "" : "s"}</div>
                <ul className="space-y-0.5 text-[12px]">{m.neighbours.map((n: any) => <li key={n.label}>→ <span className="font-medium">{n.label}</span> <span className="text-muted">{n.relation}</span> <span className="text-faint">×{n.weight}</span></li>)}</ul>
              </Card>
            ))}
          </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <Card className="p-3">
          <div className="mb-2 text-[12.5px] font-semibold">Most connected entities</div>
          <table className="w-full text-[12px]"><tbody>{data.top_entities.map((e: any) => (
            <tr key={e.label} className="border-t border-line/60"><td className="py-1">{e.label}</td><td className="py-1 text-muted">{e.type}</td><td className="py-1 text-right font-mono">{e.degree}</td><td className="py-1 pl-2 text-right text-faint">{e.papers} papers</td></tr>
          ))}</tbody></table>
        </Card>
        <Card className="max-h-[360px] overflow-auto p-3">
          <div className="mb-2 text-[12.5px] font-semibold">Largest communities</div>
          {data.communities.map((c: any) => (
            <div key={c.index} className="mb-3 border-t border-line/60 pt-2 text-[12px]">
              <div className="mb-0.5 font-medium">#{c.index + 1} · {c.size} entities</div>
              <div className="mb-1 text-muted">{c.top.join(" · ")}</div>
              {c.report && <p className="whitespace-pre-line text-[11.5px] text-faint">{c.report.slice(0, 320)}{c.report.length > 320 ? "…" : ""}</p>}
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}

/** The latest complete run of each eval kind, in compact form, for the experiment-log lesson. */
export function EvalResultsWidget() {
  const [runs, setRuns] = useState<any[] | null>(null);
  const [kind, setKind] = useState<"retrieval" | "e2e" | "global">("retrieval");
  const [loaded, setLoaded] = useState<{ id: string; exp: Json } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.evalRuns().then(setRuns).catch(() => setErr(API_DOWN)); }, []);
  const pick = (runs ?? []).filter((r) => r.run_id.startsWith(kind)).sort((a, b) => (b.n ?? 0) - (a.n ?? 0) || (a.run_id < b.run_id ? 1 : -1))[0];
  const pickId: string | undefined = pick?.run_id;
  useEffect(() => { if (pickId) api.evalRun(pickId).then((e) => setLoaded({ id: pickId, exp: e })).catch(() => setErr(API_DOWN)); }, [pickId]);
  const exp = loaded && loaded.id === pickId ? loaded.exp : null;
  if (err) return <p className="text-[13px] text-muted">{err}</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented size="sm" value={kind} onChange={setKind} options={[{ value: "retrieval", label: "Retrieval" }, { value: "e2e", label: "End-to-end" }, { value: "global", label: "Global Qs" }]} />
        {pick && <span className="font-mono text-[11.5px] text-faint">{pick.run_id} · {pick.n} questions</span>}
      </div>
      {runs == null ? <Spinner className="size-5" /> : !pick ? <p className="text-[13px] text-muted">No {kind} run yet.</p>
        : !exp ? <Spinner className="size-5" />
          : exp.kind === "retrieval" ? <RetrievalReport exp={exp} compact /> : exp.kind === "global" ? <GlobalReport exp={exp} compact /> : <E2EReport exp={exp} compact />}
    </div>
  );
}
