"use client";

/**
 * Small, dependency-free SVG charts for eval results. Shared by the Evals page and the lab.
 *
 * Conventions (dataviz skill): rows are direct-labelled so identity never relies on colour; one
 * axis per chart; thin marks with 4px rounded data ends; uncertainty drawn as CI whiskers; text in
 * text tokens, never series colours; every mark has a hover tooltip; tables sit next to charts.
 */

import { useState, type ReactNode } from "react";
import { cn } from "@/components/ui";

export type Ci = { mean: number; low?: number; high?: number; n?: number };

export const pct = (v?: number | null, d = 0) => (v == null || Number.isNaN(v) ? "–" : `${(v * 100).toFixed(d)}%`);
export const num = (v?: number | null, d = 2) => (v == null || Number.isNaN(v) ? "–" : v.toFixed(d));
export const secs = (ms?: number | null) => (ms == null ? "–" : ms >= 10000 ? `${(ms / 1000).toFixed(0)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

function Tip({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-[11.5px] shadow-lg" style={{ left: x, top: y - 8 }}>
      {children}
    </div>
  );
}

/** Horizontal bars with 95% CI whiskers. One row per configuration, labelled at the left. */
export function BarCI({ rows, max = 1, format = (v: number) => pct(v), best, height = 26, unit = "" }: {
  rows: { label: string; ci: Ci; note?: string }[];
  max?: number; format?: (v: number) => string; best?: string; height?: number; unit?: string;
}) {
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const W = 640, L = 190, R = 70, plot = W - L - R;
  const H = rows.length * height + 28;
  const sx = (v: number) => L + (Math.max(0, Math.min(v, max)) / max) * plot;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Bar chart with confidence intervals">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={sx(t)} x2={sx(t)} y1={4} y2={H - 22} stroke="var(--border)" strokeDasharray={t === 0 ? undefined : "2 3"} />
            <text x={sx(t)} y={H - 8} textAnchor="middle" className="fill-[var(--faint)] text-[10px]">{format(t)}{unit}</text>
          </g>
        ))}
        {rows.map((r, i) => {
          const y = 6 + i * height, bh = height - 10;
          const isBest = best === r.label;
          return (
            <g key={r.label} onMouseMove={(e) => { const b = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); setHover({ i, x: e.clientX - b.left, y: e.clientY - b.top }); }} onMouseLeave={() => setHover(null)}>
              <rect x={0} y={y - 3} width={W} height={height} fill="transparent" />
              <text x={L - 10} y={y + bh / 2 + 4} textAnchor="end" className={cn("text-[11.5px]", isBest ? "fill-[var(--text)] font-semibold" : "fill-[var(--muted)]")}>{r.label}</text>
              <rect x={L} y={y} width={Math.max(0, sx(r.ci.mean) - L)} height={bh} rx={4} fill={isBest ? "var(--series-1)" : "var(--seq-track)"} />
              {r.ci.low != null && r.ci.high != null && (
                <g stroke="var(--text)" strokeWidth={1.5} opacity={0.75}>
                  <line x1={sx(r.ci.low)} x2={sx(r.ci.high)} y1={y + bh / 2} y2={y + bh / 2} />
                  <line x1={sx(r.ci.low)} x2={sx(r.ci.low)} y1={y + 4} y2={y + bh - 4} />
                  <line x1={sx(r.ci.high)} x2={sx(r.ci.high)} y1={y + 4} y2={y + bh - 4} />
                </g>
              )}
              <text x={W - R + 8} y={y + bh / 2 + 4} className="fill-[var(--text)] font-mono text-[11px]">{format(r.ci.mean)}{unit}</text>
            </g>
          );
        })}
      </svg>
      {hover && rows[hover.i] && (
        <Tip x={hover.x} y={hover.y}>
          <div className="font-medium">{rows[hover.i].label}</div>
          <div className="font-mono">{format(rows[hover.i].ci.mean)}{unit}{rows[hover.i].ci.low != null && ` [${format(rows[hover.i].ci.low!)}, ${format(rows[hover.i].ci.high!)}]`}</div>
          {rows[hover.i].ci.n != null && <div className="text-faint">n = {rows[hover.i].ci.n}{rows[hover.i].note ? ` · ${rows[hover.i].note}` : ""}</div>}
        </Tip>
      )}
    </div>
  );
}

/** Quality vs latency: one labelled point per configuration, log-scale latency, CI on quality. */
export function TradeoffScatter({ points, yLabel, yFormat = (v: number) => pct(v), xLabel = "Median latency (log scale)" }: {
  points: { label: string; x: number; y: Ci }[]; yLabel: string; yFormat?: (v: number) => string; xLabel?: string;
}) {
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const W = 640, H = 300, L = 56, R = 24, T = 16, B = 44;
  const xs = points.map((p) => Math.max(p.x, 1));
  const lx0 = Math.floor(Math.log10(Math.min(...xs))), lx1 = Math.ceil(Math.log10(Math.max(...xs)));
  const span = Math.max(lx1 - lx0, 1);
  const sx = (v: number) => L + ((Math.log10(Math.max(v, 1)) - lx0) / span) * (W - L - R);
  const sy = (v: number) => T + (1 - v) * (H - T - B);
  const decades = Array.from({ length: span + 1 }, (_, i) => 10 ** (lx0 + i));
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${yLabel} against latency`}>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} stroke="var(--border)" strokeDasharray={t ? "2 3" : undefined} />
            <text x={L - 8} y={sy(t) + 3} textAnchor="end" className="fill-[var(--faint)] text-[10px]">{yFormat(t)}</text>
          </g>
        ))}
        {decades.map((d) => (
          <text key={d} x={sx(d)} y={H - B + 16} textAnchor="middle" className="fill-[var(--faint)] text-[10px]">{secs(d)}</text>
        ))}
        <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" className="fill-[var(--muted)] text-[11px]">{xLabel}</text>
        <text x={14} y={(T + H - B) / 2} textAnchor="middle" transform={`rotate(-90 14 ${(T + H - B) / 2})`} className="fill-[var(--muted)] text-[11px]">{yLabel}</text>
        {points.map((p, i) => (
          <g key={p.label} onMouseMove={(e) => { const b = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); setHover({ i, x: e.clientX - b.left, y: e.clientY - b.top }); }} onMouseLeave={() => setHover(null)}>
            {p.y.low != null && p.y.high != null && <line x1={sx(p.x)} x2={sx(p.x)} y1={sy(p.y.low)} y2={sy(p.y.high)} stroke="var(--text)" strokeWidth={1.5} opacity={0.35} />}
            <circle cx={sx(p.x)} cy={sy(p.y.mean)} r={14} fill="transparent" />
            <circle cx={sx(p.x)} cy={sy(p.y.mean)} r={5.5} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
            <text x={sx(p.x) + 9} y={sy(p.y.mean) - 7} className="fill-[var(--text)] text-[11px]">{p.label}</text>
          </g>
        ))}
      </svg>
      {hover != null && (
        <Tip x={hover.x} y={hover.y}>
          <div className="font-medium">{points[hover.i].label}</div>
          <div className="font-mono">{yLabel}: {yFormat(points[hover.i].y.mean)}{points[hover.i].y.low != null && ` [${yFormat(points[hover.i].y.low!)}, ${yFormat(points[hover.i].y.high!)}]`}</div>
          <div className="font-mono">latency p50: {secs(points[hover.i].x)}</div>
        </Tip>
      )}
    </div>
  );
}

/** Where the time goes: median ms per harness stage group, stacked, one row per configuration. */
export const STAGE_GROUPS: { key: string; label: string; nodes: string[]; color: string }[] = [
  { key: "guards", label: "Guardrails", nodes: ["guard_input", "guard_output"], color: "var(--series-8)" },
  { key: "control", label: "Routing & control", nodes: ["route", "condense", "rewrite", "grade", "finalize", "abstain", "chitchat", "overview_context"], color: "var(--series-4)" },
  { key: "retrieve", label: "Retrieval", nodes: ["retrieve"], color: "var(--series-1)" },
  { key: "rerank", label: "Rerank", nodes: ["rerank"], color: "var(--series-3)" },
  { key: "generate", label: "Generation", nodes: ["generate"], color: "var(--series-7)" },
  { key: "verify", label: "Verification", nodes: ["verify"], color: "var(--series-2)" },
];

export function StageBars({ rows }: { rows: { label: string; stages: Record<string, number | null> }[] }) {
  const [hover, setHover] = useState<{ r: number; g: string; x: number; y: number } | null>(null);
  const data = rows.map((r) => ({ label: r.label, parts: STAGE_GROUPS.map((g) => ({ ...g, ms: g.nodes.reduce((a, n) => a + (r.stages[n] ?? 0), 0) })) }));
  const max = Math.max(...data.map((d) => d.parts.reduce((a, p) => a + p.ms, 0)), 1);
  const W = 640, L = 150, R = 60, rowH = 26;
  const H = data.length * rowH + 8;
  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-muted">
        {STAGE_GROUPS.map((g) => <span key={g.key} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: g.color }} />{g.label}</span>)}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Median latency per stage">
        {data.map((d, i) => {
          let x = L;
          const y = 4 + i * rowH, bh = rowH - 10;
          const total = d.parts.reduce((a, p) => a + p.ms, 0);
          return (
            <g key={d.label}>
              <text x={L - 10} y={y + bh / 2 + 4} textAnchor="end" className="fill-[var(--muted)] text-[11.5px]">{d.label}</text>
              {d.parts.filter((p) => p.ms > 0).map((p) => {
                const w = (p.ms / max) * (W - L - R);
                const rect = (
                  <rect key={p.key} x={x} y={y} width={Math.max(w - 2, 0.5)} height={bh} rx={3} fill={p.color}
                    onMouseMove={(e) => { const b = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); setHover({ r: i, g: p.key, x: e.clientX - b.left, y: e.clientY - b.top }); }}
                    onMouseLeave={() => setHover(null)} />
                );
                x += w;
                return rect;
              })}
              <text x={x + 6} y={y + bh / 2 + 4} className="fill-[var(--text)] font-mono text-[11px]">{secs(total)}</text>
            </g>
          );
        })}
      </svg>
      {hover && (() => {
        const p = data[hover.r].parts.find((q) => q.key === hover.g)!;
        return <Tip x={hover.x} y={hover.y}><div className="font-medium">{data[hover.r].label} · {p.label}</div><div className="font-mono">{secs(p.ms)} (median)</div></Tip>;
      })()}
    </div>
  );
}

/** Per-question outcome matrix: rows = questions, columns = configurations. Icon + colour, never colour alone. */
export function OutcomeMatrix({ configs, rows }: { configs: string[]; rows: { id: string; category: string; cells: (boolean | null)[] }[] }) {
  return (
    <div className="max-h-[480px] overflow-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-[11.5px]">
        <thead className="sticky top-0 bg-surface-2">
          <tr><th className="px-2 py-1.5 text-left font-medium">Question</th><th className="px-2 py-1.5 text-left font-medium">Type</th>{configs.map((c) => <th key={c} className="px-2 py-1.5 text-center font-medium">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-line">
              <td className="px-2 py-1 font-mono">{r.id}</td>
              <td className="px-2 py-1 text-muted">{r.category.replace("_", " ")}</td>
              {r.cells.map((v, i) => (
                <td key={i} className="px-2 py-1 text-center">
                  {v == null ? <span className="text-faint">–</span> : v
                    ? <span className="inline-flex items-center gap-1 rounded px-1.5" style={{ color: "var(--status-good)" }} title="pass">✓</span>
                    : <span className="inline-flex items-center gap-1 rounded px-1.5" style={{ color: "var(--status-critical)" }} title="fail">✗</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
