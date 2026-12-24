"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Workflow } from "lucide-react";
import type { StepEvent } from "@/lib/api";
import { FLOW_LAYOUT, LAYER, NODE_LAYER, NODE_SHORT } from "@/lib/harness";
import { Badge, cn, EmptyState, fmtMs } from "@/components/ui";
import { StepDetails } from "./StepDetails";

type NodeState = "idle" | "running" | "done" | "skipped";

const EDGES: [string, string, boolean?][] = [
  ["guard_input", "route"], ["route", "condense"], ["condense", "retrieve"], ["condense", "rewrite", true],
  ["rewrite", "retrieve"], ["retrieve", "rerank"], ["rerank", "grade"], ["grade", "generate"],
  ["grade", "rewrite", true], ["grade", "abstain", true], ["generate", "verify"], ["verify", "guard_output"],
  ["verify", "abstain", true], ["guard_output", "finalize"], ["abstain", "finalize"], ["guard_input", "finalize", true],
];

const pos = (id: string) => {
  const p = FLOW_LAYOUT.find((n) => n.id === id)!;
  return { x: 12.5 + p.col * 25, y: 17 + p.row * 33 };
};

export function FlowDiagram({ states, onSelect, selected }: { states: Record<string, NodeState>; onSelect?: (id: string) => void; selected?: string | null }) {
  return (
    <div className="relative h-[176px] w-full select-none">
      <svg className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <defs>
          <marker id="gw-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="var(--border-strong)" />
          </marker>
        </defs>
        {EDGES.map(([a, b, dashed]) => {
          const p1 = pos(a), p2 = pos(b);
          const active = states[a] === "done" && (states[b] === "done" || states[b] === "running");
          return (
            <line key={`${a}-${b}`} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
              stroke={active ? "var(--accent)" : "var(--border-strong)"} strokeWidth={active ? 1.4 : 0.8}
              strokeDasharray={dashed ? "2 1.6" : undefined} vectorEffect="non-scaling-stroke"
              markerEnd="url(#gw-arrow)" opacity={active ? 1 : 0.7} />
          );
        })}
      </svg>
      {FLOW_LAYOUT.map(({ id }) => {
        const p = pos(id);
        const st = states[id] || "idle";
        const layer = LAYER[NODE_LAYER[id]];
        return (
          <button key={id} onClick={() => onSelect?.(id)} title={layer.blurb}
            style={{ left: `${p.x}%`, top: `${p.y}%` }}
            className={cn(
              "absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all",
              st === "idle" && "border-line bg-surface text-faint",
              st === "skipped" && "border-dashed border-line bg-surface text-faint line-through",
              st === "running" && cn("gw-running border-accent bg-accent text-accent-text"),
              st === "done" && cn("border-transparent", layer.soft, layer.text),
              selected === id && "ring-2 ring-accent ring-offset-1 ring-offset-surface",
            )}>
            <span className={cn("mr-1 inline-block size-1.5 rounded-full align-middle", st === "running" ? "bg-white" : layer.dot)} />
            {NODE_SHORT[id]}
          </button>
        );
      })}
    </div>
  );
}

export function deriveStates(steps: StepEvent[], running: string | null): Record<string, NodeState> {
  const s: Record<string, NodeState> = {};
  for (const st of steps) s[st.node] = st.details?.skipped ? "skipped" : "done";
  if (running) s[running] = "running";
  return s;
}

export function HarnessInspector({ steps, running, live }: { steps: StepEvent[]; running: string | null; live: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const states = useMemo(() => deriveStates(steps, running), [steps, running]);
  const total = steps.reduce((a, s) => a + (s.ms || 0), 0);
  const max = Math.max(1, ...steps.map((s) => s.ms || 0));

  if (!steps.length && !running) {
    return (
      <EmptyState icon={<Workflow className="size-5" />} title="The harness, live">
        Ask a question and watch each layer run: guards, retrieval, reranking, generation and verification, with timings and the evidence behind every decision.
      </EmptyState>
    );
  }

  const visible = selected ? steps.filter((s) => s.node === selected) : steps;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-surface-2/50 p-2">
        <FlowDiagram states={states} onSelect={(id) => setSelected(selected === id ? null : id)} selected={selected} />
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-line px-1 pt-2 text-[10.5px] text-muted">
          {Object.entries(LAYER).map(([k, l]) => <span key={k} className="flex items-center gap-1" title={l.blurb}><span className={cn("size-2 rounded-full", l.dot)} />{l.label}</span>)}
          <span className="text-faint">· dashed = conditional path</span>
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between text-[12px]">
          <span className="font-semibold">Timeline {selected && <button className="ml-1 font-normal text-accent" onClick={() => setSelected(null)}>· show all</button>}</span>
          <span className="font-mono text-muted">{live && running ? "running…" : `total ${fmtMs(total)}`}</span>
        </div>
        <div className="space-y-1.5">
          {visible.map((s, i) => {
            const layer = LAYER[s.layer];
            const isOpen = open[i] ?? (s.node === "verify" || s.node === "retrieve");
            return (
              <div key={`${s.node}-${i}`} className="gw-fade-in rounded-lg border border-line bg-surface">
                <button onClick={() => setOpen({ ...open, [i]: !isOpen })} className="flex w-full cursor-pointer items-center gap-2 px-2.5 py-2 text-left">
                  {isOpen ? <ChevronDown className="size-3.5 text-faint" /> : <ChevronRight className="size-3.5 text-faint" />}
                  <span className={cn("size-2 shrink-0 rounded-full", layer.dot)} />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{s.label}</span>
                  <Badge tone={layer.tone} className="hidden sm:inline-flex">{layer.label}</Badge>
                  <span className="hidden text-[10px] text-faint xl:inline">{s.method}</span>
                  <div className="hidden w-16 sm:block"><div className="h-1 rounded-full bg-surface-3"><div className={cn("h-1 rounded-full", layer.dot)} style={{ width: `${((s.ms || 0) / max) * 100}%` }} /></div></div>
                  <span className="w-12 text-right font-mono text-[11px] tabular-nums text-muted">{fmtMs(s.ms)}</span>
                </button>
                {isOpen && (
                  <div className="border-t border-line px-3 py-2.5">
                    <div className="mb-2 text-[11.5px] italic text-muted">{s.explain}</div>
                    <StepDetails step={s} />
                  </div>
                )}
              </div>
            );
          })}
          {running && (
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-accent/50 px-2.5 py-2 text-[12.5px] text-accent">
              <span className="gw-running size-2 rounded-full bg-accent" /> {NODE_SHORT[running] || running}…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
