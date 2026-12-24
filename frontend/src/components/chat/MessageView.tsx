"use client";

import { useState } from "react";
import { Check, Clock, Copy, History, ThumbsDown, ThumbsUp, TriangleAlert, Workflow } from "lucide-react";
import { api, Citation, Message, RunResult } from "@/lib/api";
import { OUTCOME } from "@/lib/harness";
import { Badge, cn, fmtMs } from "@/components/ui";
import { Answer } from "./Answer";

export type ChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; message?: Message; live?: { text: string; result?: RunResult; error?: string; streaming: boolean; stepLabel?: string } };

function GroundingMeter({ score }: { score: number }) {
  const tone = score >= 0.5 ? "bg-ok" : score >= 0.3 ? "bg-warn" : "bg-danger";
  return (
    <span className="flex items-center gap-1.5" title="Minimum per-sentence groundedness (HHEM). Below 0.5 counts as unsupported.">
      <span className="h-1.5 w-12 overflow-hidden rounded-full bg-surface-3"><span className={cn("block h-full rounded-full", tone)} style={{ width: `${score * 100}%` }} /></span>
      <span className="font-mono">{score.toFixed(2)}</span>
    </span>
  );
}

export function UserBubble({ text }: { text: string }) {
  return (
    <div className="gw-fade-in flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-[14px] leading-relaxed text-accent-text shadow-sm">{text}</div>
    </div>
  );
}

export function AssistantMessage({ item, onOpen, onInspect, inspecting }: {
  item: Extract<ChatItem, { kind: "assistant" }>; onOpen: (c: Citation) => void; onInspect: () => void; inspecting: boolean;
}) {
  const [rated, setRated] = useState<1 | -1 | null>(null);
  const [copied, setCopied] = useState(false);
  const m = item.message;
  const live = item.live;
  const text = m?.content ?? live?.text ?? "";
  const citations = m?.citations ?? live?.result?.citations ?? [];
  const outcome = m?.outcome ?? live?.result?.outcome;
  const grounding = live?.result?.grounding ?? (m?.trace?.find((s) => s.node === "verify")?.details?.grounding as RunResult["grounding"]);
  const latency = m?.latency_ms ?? live?.result?.latency_ms;
  const ttft = live?.result?.ttft_ms;
  const messageId = m?.id ?? live?.result?.message_id;
  const unsupported = grounding?.sentences?.filter((s) => s.supported === false) ?? [];
  const meta = outcome ? OUTCOME[outcome] ?? { label: outcome, tone: "neutral" as const, hint: "" } : null;
  const cited = citations.filter((c) => c.cited);

  const rate = async (r: 1 | -1) => { if (!messageId) return; setRated(r); await api.feedback(messageId, r); };

  return (
    <div className="gw-fade-in group">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="grid size-6 place-items-center rounded-lg bg-gradient-to-br from-accent to-model text-[10px] font-bold text-white">G</span>
        {meta && <Badge tone={meta.tone} title={meta.hint}>{meta.label}</Badge>}
        {m?.stale && <Badge tone="warn" title="The notebook's sources changed after this answer was written."><History className="size-3" />Sources changed since</Badge>}
        {live?.streaming && <span className="text-[12px] text-muted">{live.stepLabel ? `${live.stepLabel}…` : "Thinking…"}</span>}
      </div>

      {live?.error ? (
        <div className="rounded-xl bg-danger-soft p-3 text-[13px] text-danger">{live.error}</div>
      ) : text ? (
        <Answer text={text} citations={citations} onOpen={onOpen} streaming={live?.streaming} />
      ) : live?.streaming ? (
        <div className="space-y-2 py-1"><div className="gw-shimmer h-3 w-11/12 rounded" /><div className="gw-shimmer h-3 w-4/5 rounded" /><div className="gw-shimmer h-3 w-2/3 rounded" /></div>
      ) : null}

      {!live?.streaming && unsupported.length > 0 && outcome === "answered_flagged" && (
        <div className="mt-3 rounded-xl border border-warn/40 bg-warn-soft/50 p-3 text-[12.5px]">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-warn"><TriangleAlert className="size-3.5" />Not verified against the sources</div>
          <ul className="list-disc space-y-0.5 pl-5 text-ink/80">{unsupported.map((s, i) => <li key={i}>{s.text}</li>)}</ul>
        </div>
      )}

      {!live?.streaming && cited.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {cited.map((c, i) => (
            <button key={c.label} onClick={() => onOpen(c)}
              className="flex max-w-[260px] cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-[11.5px] hover:border-accent hover:bg-accent-soft/40">
              <span className="font-mono font-semibold text-accent">{i + 1}</span>
              <span className="truncate">{c.title}</span>
              {c.page_start && <span className="shrink-0 text-muted">p.{c.page_start}</span>}
            </button>
          ))}
        </div>
      )}

      {!live?.streaming && (outcome || m) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11.5px] text-muted">
          {grounding?.available && grounding.score_min != null && <GroundingMeter score={grounding.score_min} />}
          {latency != null && <span className="flex items-center gap-1"><Clock className="size-3" />{fmtMs(latency)}{ttft ? ` · first token ${fmtMs(ttft)}` : ""}</span>}
          <button onClick={onInspect} className={cn("flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surface-2 hover:text-ink", inspecting && "bg-accent-soft text-accent")}>
            <Workflow className="size-3" />Show harness
          </button>
          <span className="ml-auto flex items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
            <button onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1200); }} className="cursor-pointer rounded-md p-1 hover:bg-surface-2" aria-label="Copy answer">
              {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
            </button>
            {messageId && <>
              <button onClick={() => rate(1)} className={cn("cursor-pointer rounded-md p-1 hover:bg-surface-2", rated === 1 && "text-ok")} aria-label="Good answer"><ThumbsUp className="size-3.5" /></button>
              <button onClick={() => rate(-1)} className={cn("cursor-pointer rounded-md p-1 hover:bg-surface-2", rated === -1 && "text-danger")} aria-label="Bad answer"><ThumbsDown className="size-3.5" /></button>
            </>}
          </span>
        </div>
      )}
    </div>
  );
}
