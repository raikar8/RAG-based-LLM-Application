"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { useMemo, useState } from "react";
import type { Citation } from "@/lib/api";
import { cn } from "@/components/ui";

/** Turn [S1] / [S2, S4] markers into markdown links the renderer swaps for citation chips. */
function linkCitations(md: string): string {
  return md.replace(/\[(S\d+(?:\s*,\s*S\d+)*)\]/g, (_m, group: string) =>
    group.split(",").map((s) => `[${s.trim()}](#cite-${s.trim()})`).join(""),
  );
}

export function CitationChip({ label, citation, index, onOpen }: { label: string; citation?: Citation; index: number; onOpen?: (c: Citation) => void }) {
  const [hover, setHover] = useState(false);
  if (!citation) return <sup className="text-faint">[{label}]</sup>;
  return (
    <span className="relative inline-block" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button
        onClick={() => onOpen?.(citation)}
        className="mx-0.5 inline-grid h-[18px] min-w-[18px] cursor-pointer place-items-center rounded-full bg-accent-soft px-1 align-[2px] font-mono text-[10.5px] font-semibold text-accent transition-colors hover:bg-accent hover:text-accent-text"
        aria-label={`Citation ${index}: ${citation.title}`}
      >{index}</button>
      {hover && (
        <span className="gw-fade-in absolute bottom-full left-1/2 z-30 mb-2 block w-80 -translate-x-1/2 rounded-xl border border-line bg-surface p-3 text-left shadow-pop">
          <span className="block text-[12px] font-semibold leading-snug text-ink">{citation.title}</span>
          <span className="mt-0.5 block text-[11px] text-muted">
            {citation.headings?.length ? citation.headings.join(" › ") : "—"}
            {citation.page_start ? ` · p.${citation.page_start}${citation.page_end && citation.page_end !== citation.page_start ? `–${citation.page_end}` : ""}` : ""}
          </span>
          <span className="mt-2 line-clamp-6 block text-[12px] leading-relaxed text-ink/90">{citation.text}</span>
          <span className="mt-2 block text-[10.5px] font-medium text-accent">Click to open the source{citation.page_start ? " at this page" : ""}</span>
        </span>
      )}
    </span>
  );
}

export function Answer({ text, citations, onOpen, streaming }: { text: string; citations: Citation[]; onOpen?: (c: Citation) => void; streaming?: boolean }) {
  const byLabel = useMemo(() => Object.fromEntries(citations.map((c) => [c.label, c])), [citations]);
  // Number citations in order of first appearance, like a paper.
  const order = useMemo(() => {
    const seen: string[] = [];
    for (const m of text.matchAll(/S\d+/g)) if (!seen.includes(m[0])) seen.push(m[0]);
    return seen;
  }, [text]);
  const md = useMemo(() => linkCitations(text), [text]);

  return (
    <div className={cn("prose-gw", streaming && "gw-caret")}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith("#cite-")) {
              const label = href.slice(6);
              return <CitationChip label={label} citation={byLabel[label]} index={order.indexOf(label) + 1 || 0} onOpen={onOpen} />;
            }
            return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
          },
        }}
      >{md || (streaming ? "" : "_(empty answer)_")}</ReactMarkdown>
    </div>
  );
}
