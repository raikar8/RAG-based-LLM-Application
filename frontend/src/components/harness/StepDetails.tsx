"use client";

import { ArrowRight, Check, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import type { CandidateBrief, Json, StepEvent } from "@/lib/api";
import { Badge, cn, fmtMs } from "@/components/ui";

function ScoreBar({ value, tone = "accent", max = 1 }: { value: number | null | undefined; tone?: "accent" | "ok" | "warn" | "danger" | "tool"; max?: number }) {
  const v = value == null ? 0 : Math.max(0, Math.min(1, value / max));
  const color = { accent: "bg-accent", ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", tool: "bg-tool" }[tone];
  return (
    <div className="flex items-center gap-1.5">
      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-3"><div className={cn("h-full rounded-full", color)} style={{ width: `${v * 100}%` }} /></div>
      <span className="w-9 text-right font-mono text-[10.5px] tabular-nums text-muted">{value == null ? "—" : value.toFixed(value < 0.01 && value > 0 ? 4 : 2)}</span>
    </div>
  );
}

export function CandidateTable({ rows, show }: { rows: CandidateBrief[]; show: ("dense" | "sparse" | "rrf" | "rerank" | "move")[] }) {
  if (!rows?.length) return <div className="text-[12px] text-muted">No candidates.</div>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11.5px]">
        <thead>
          <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
            <th className="py-1 pr-2 font-medium">#</th>
            <th className="py-1 pr-2 font-medium">Passage</th>
            {show.includes("dense") && <th className="py-1 pr-2 font-medium" title="Rank in semantic (vector) search">Dense</th>}
            {show.includes("sparse") && <th className="py-1 pr-2 font-medium" title="Rank in BM25 keyword search">BM25</th>}
            {show.includes("rrf") && <th className="py-1 pr-2 font-medium" title="Reciprocal Rank Fusion score">RRF</th>}
            {show.includes("move") && <th className="py-1 pr-2 font-medium">Move</th>}
            {show.includes("rerank") && <th className="py-1 font-medium" title="Cross-encoder relevance (0-1)">Rerank</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((c, i) => (
            <tr key={c.id} className="border-t border-line align-top">
              <td className="py-1.5 pr-2 font-mono text-faint">{i + 1}</td>
              <td className="py-1.5 pr-2">
                <div className="line-clamp-1 font-medium">{c.title}{c.page_start ? <span className="font-normal text-muted"> · p.{c.page_start}</span> : null}</div>
                <div className="line-clamp-2 text-muted">{c.preview}</div>
              </td>
              {show.includes("dense") && <td className="py-1.5 pr-2 font-mono tabular-nums">{c.dense_rank ?? <span className="text-faint">–</span>}</td>}
              {show.includes("sparse") && <td className="py-1.5 pr-2 font-mono tabular-nums">{c.sparse_rank ?? <span className="text-faint">–</span>}</td>}
              {show.includes("rrf") && <td className="py-1.5 pr-2 font-mono tabular-nums text-muted">{c.rrf_score?.toFixed(4) ?? "–"}</td>}
              {show.includes("move") && (
                <td className="py-1.5 pr-2 font-mono tabular-nums">
                  {c.rank_before != null && c.rank_after != null ? (
                    <span className={cn(c.rank_before > c.rank_after ? "text-ok" : c.rank_before < c.rank_after ? "text-danger" : "text-muted")}>
                      {c.rank_before}→{c.rank_after}
                    </span>
                  ) : "–"}
                </td>
              )}
              {show.includes("rerank") && <td className="py-1.5"><ScoreBar value={c.rerank_score} tone="tool" /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-baseline justify-between gap-3 py-0.5 text-[12px]"><span className="text-muted">{k}</span><span className="text-right font-medium">{v}</span></div>;
}

export function StepDetails({ step }: { step: StepEvent }) {
  const d = step.details || {};
  if (d.skipped) return <div className="text-[12px] text-muted">Skipped{d.reason ? `: ${d.reason}` : ""} (disabled in this harness configuration).</div>;

  switch (step.node) {
    case "guard_input":
    case "guard_output":
      return (
        <div className="space-y-2">
          {d.injection && (
            <div className="rounded-lg border border-line p-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium">
                {d.injection.flagged ? <ShieldAlert className="size-3.5 text-danger" /> : <ShieldCheck className="size-3.5 text-ok" />} Prompt-injection classifier
              </div>
              <ScoreBar value={d.injection.score} tone={d.injection.flagged ? "danger" : "ok"} />
              <div className="mt-1 font-mono text-[10.5px] text-faint">{d.injection.model}</div>
            </div>
          )}
          {d.safety && (
            <div className="rounded-lg border border-line p-2.5 text-[12px]">
              <div className="flex items-center gap-1.5 font-medium">
                {d.safety.safe ? <ShieldCheck className="size-3.5 text-ok" /> : <ShieldAlert className="size-3.5 text-danger" />} Llama Guard: {d.safety.safe ? "safe" : "unsafe"}
                {!d.safety.available && <Badge tone="warn">guard offline</Badge>}
              </div>
              {d.safety.categories?.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{d.safety.categories.map((c: string) => <Badge key={c} tone="danger">{c}</Badge>)}</div>}
            </div>
          )}
          {d.pii_masked != null && <KV k="PII entities masked in answer" v={d.pii_masked} />}
        </div>
      );
    case "route":
      return <KV k="Route" v={<Badge tone="guide">{d.route}</Badge>} />;
    case "condense":
      return (
        <div className="space-y-1.5 text-[12px]">
          <div className="text-muted">“{d.original}”</div>
          <ArrowRight className="size-3.5 text-faint" />
          <div className="font-medium">“{d.standalone}”</div>
        </div>
      );
    case "rewrite":
      return (
        <div className="space-y-1.5 text-[12px]">
          <div className="text-muted">Search for “{d.from}” found nothing relevant. New query:</div>
          <div className="rounded-md bg-guide-soft px-2 py-1 font-medium text-guide">{d.to}</div>
        </div>
      );
    case "retrieve":
      return (
        <div className="space-y-2">
          <div className="rounded-md bg-surface-2 px-2 py-1 text-[12px]"><span className="text-muted">query · </span>{d.query}</div>
          <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
            <div className="rounded-md border border-line py-1"><div className="font-mono text-sm font-semibold">{d.n_dense}</div>dense hits</div>
            <div className="rounded-md border border-line py-1"><div className="font-mono text-sm font-semibold">{d.n_sparse}</div>BM25 hits</div>
            <div className="rounded-md border border-line py-1"><div className="font-mono text-sm font-semibold">{d.both}</div>found by both</div>
          </div>
          <CandidateTable rows={d.top || []} show={["dense", "sparse", "rrf"]} />
        </div>
      );
    case "rerank":
      return (
        <div className="space-y-2">
          <KV k="Cross-encoder" v={<span className="font-mono text-[11px]">{d.model}</span>} />
          <KV k="Passages scored" v={d.scored} />
          <CandidateTable rows={d.top || []} show={["move", "rerank"]} />
        </div>
      );
    case "grade":
      return (
        <div className="space-y-1">
          {d.threshold != null && <KV k="Relevance threshold" v={d.threshold} />}
          <KV k="Above threshold" v={`${d.above_threshold} / ${d.candidates}`} />
          <KV k="Passages sent to the model" v={d.selected} />
          <KV k="Context tokens" v={`${d.context_tokens} / ${d.budget}`} />
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-3"><div className="h-full bg-sensor" style={{ width: `${Math.min(100, (d.context_tokens / d.budget) * 100)}%` }} /></div>
          {d.trimmed_by_budget > 0 && <div className="text-[11.5px] text-warn">{d.trimmed_by_budget} passage(s) dropped to stay within the token budget.</div>}
          <KV k="Decision" v={<Badge tone={d.selected ? "sensor" : "warn"}>{d.decision}</Badge>} />
        </div>
      );
    case "generate":
      return (
        <div className="space-y-0.5">
          <KV k="Attempt" v={d.attempt} />
          <KV k="Time to first token" v={fmtMs(d.ttft_ms)} />
          <KV k="Passages in context" v={d.passages} />
          {d.usage?.input_tokens != null && <KV k="Tokens in / out" v={`${d.usage.input_tokens} / ${d.usage.output_tokens}`} />}
        </div>
      );
    case "verify":
      return (
        <div className="space-y-2">
          {d.citations && (
            <div className="rounded-lg border border-line p-2.5">
              <div className="mb-1 text-[12px] font-medium">Citation check <span className="font-normal text-muted">(deterministic)</span></div>
              <KV k="Sentences with a valid citation" v={`${Math.round(d.citations.coverage * 100)}%`} />
              <KV k="Invented citation ids removed" v={d.citations.invalid_ids?.length ? d.citations.invalid_ids.join(", ") : "none"} />
            </div>
          )}
          {d.grounding && (
            <div className="rounded-lg border border-line p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[12px] font-medium">
                <span>Groundedness <span className="font-normal text-muted">(HHEM-2.1)</span></span>
                <span className="font-mono text-[11px]">min {d.grounding.score_min?.toFixed(2)}</span>
              </div>
              <div className="space-y-1.5">
                {(d.grounding.sentences || []).map((s: Json, i: number) => (
                  <div key={i} className="flex items-start gap-1.5 text-[11.5px]">
                    {s.supported ? <Check className="mt-0.5 size-3 shrink-0 text-ok" /> : <TriangleAlert className="mt-0.5 size-3 shrink-0 text-warn" />}
                    <span className={cn("flex-1", !s.supported && "text-warn")}>{s.text}</span>
                    <span className="font-mono text-[10.5px] text-muted">{s.score?.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <KV k="Decision" v={<Badge tone={d.decision === "accept" ? "ok" : d.decision?.startsWith("regenerate") ? "warn" : "neutral"}>{d.decision}</Badge>} />
        </div>
      );
    case "abstain":
      return <div className="text-[12px] text-muted">No supported answer. {d.nearest?.length ? "Closest passages were shown to the user." : ""}</div>;
    case "finalize":
      return <KV k="Outcome" v={<Badge>{d.outcome}</Badge>} />;
    default:
      return <pre className="overflow-x-auto text-[10.5px] text-muted">{JSON.stringify(d, null, 2)}</pre>;
  }
}
