"use client";

import { useState } from "react";
import { Card, cn, Segmented } from "@/components/ui";

// Pure-arithmetic calculators for the LLM Optimization course. No backend calls: every number is derived
// from the formulas in the lessons, so the inputs (and their sources) are shown next to the outputs.

const input = "w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm font-mono outline-none focus:border-accent";

function Num({ label, value, set, step = 1, suffix }: { label: string; value: number; set: (n: number) => void; step?: number; suffix?: string }) {
  return (
    <label className="text-[12px] text-muted">{label}
      <div className="mt-1 flex items-center gap-1">
        <input type="number" step={step} value={value} onChange={(e) => set(Math.max(0, +e.target.value))} className={input} />
        {suffix && <span className="shrink-0 text-[11px]">{suffix}</span>}
      </div>
    </label>
  );
}

const GiB = 1024 ** 3;
const fmtGiB = (b: number) => (b >= 100 * GiB ? (b / GiB).toFixed(0) : (b / GiB).toFixed(b < GiB ? 2 : 1)) + " GiB";

// Architecture values from each model's published Hugging Face config.json.
const MODELS = {
  "llama-8b": { label: "Llama 3.1 8B", params: 8.03, layers: 32, kvHeads: 8, headDim: 128 },
  "llama-70b": { label: "Llama 3.1 70B", params: 70.6, layers: 80, kvHeads: 8, headDim: 128 },
  "mistral-7b": { label: "Mistral 7B", params: 7.24, layers: 32, kvHeads: 8, headDim: 128 },
  // MoE: all 30.5B parameters must be in memory, but only ~3.3B are read per token.
  "qwen3-30b-a3b": { label: "Qwen3-30B-A3B (MoE)", params: 30.5, active: 3.3, layers: 48, kvHeads: 4, headDim: 128 },
} as const;
type ModelKey = keyof typeof MODELS | "custom";

// Peak memory bandwidth, approximate spec-sheet values. Real sustained bandwidth is lower.
const HW = {
  laptop: { label: "Laptop (dual-channel DDR5)", short: "Laptop · 80 GB/s", bw: 80 },
  rtx4090: { label: "RTX 4090", short: "RTX 4090 · 1,008 GB/s", bw: 1008 },
  h100: { label: "H100 SXM", short: "H100 · 3,350 GB/s", bw: 3350 },
} as const;
type HwKey = keyof typeof HW;

type Shape = { params: number; active?: number; layers: number; kvHeads: number; headDim: number };

export function KvMemoryWidget({ initial = "llama-8b" }: { initial?: ModelKey }) {
  const [model, setModel] = useState<ModelKey>(initial);
  const [custom, setCustom] = useState({ params: 4, active: 4, layers: 36, kvHeads: 8, headDim: 128 });
  const m: Shape = model === "custom" ? custom : MODELS[model];
  const activeParams = m.active ?? m.params;
  const [wBits, setWBits] = useState(4.8);
  const [kvBits, setKvBits] = useState(16);
  const [ctx, setCtx] = useState(8192);
  const [seqs, setSeqs] = useState(1);
  const [hw, setHw] = useState<HwKey>("laptop");

  const weightBytes = m.params * 1e9 * (wBits / 8);
  const kvPerToken = 2 * m.layers * m.kvHeads * m.headDim * (kvBits / 8);
  const kvPerSeq = kvPerToken * ctx;
  const kvTotal = kvPerSeq * seqs;
  const total = weightBytes + kvTotal;
  // Batch-1 decode reads every weight plus this sequence's KV cache once per token.
  const activeBytes = activeParams * 1e9 * (wBits / 8);
  const ceiling = (HW[hw].bw * 1e9) / (activeBytes + kvPerSeq);
  const kvShare = total ? kvTotal / total : 0;

  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-3">
        <Segmented value={model} onChange={(v) => setModel(v as ModelKey)}
          size="sm" options={[...Object.entries(MODELS).map(([k, v]) => ({ value: k as ModelKey, label: v.label })), { value: "custom" as ModelKey, label: "Custom" }]} />
        {model === "custom" && (
          <div className="grid grid-cols-2 gap-3">
            <Num label="Total parameters" value={custom.params} step={0.1} suffix="B" set={(n) => setCustom({ ...custom, params: n, active: Math.min(custom.active, n) })} />
            <Num label="Active per token (MoE; = total if dense)" value={custom.active} step={0.1} suffix="B" set={(n) => setCustom({ ...custom, active: Math.min(n, custom.params) })} />
            <Num label="Layers" value={custom.layers} set={(n) => setCustom({ ...custom, layers: n })} />
            <Num label="KV heads" value={custom.kvHeads} set={(n) => setCustom({ ...custom, kvHeads: n })} />
            <Num label="Head dimension" value={custom.headDim} set={(n) => setCustom({ ...custom, headDim: n })} />
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Num label="Weight bits (Q4_K_M ≈ 4.8, FP16 = 16)" value={wBits} step={0.1} set={setWBits} suffix="bits" />
          <Num label="KV-cache bits (FP16 = 16, q8/fp8 = 8)" value={kvBits} set={setKvBits} suffix="bits" />
          <Num label="Context per sequence" value={ctx} step={512} set={setCtx} suffix="tokens" />
          <Num label="Concurrent sequences" value={seqs} set={setSeqs} />
        </div>
        <Segmented value={hw} onChange={(v) => setHw(v as HwKey)} size="sm" options={Object.entries(HW).map(([k, v]) => ({ value: k as HwKey, label: v.short, title: `${v.label}, ~${v.bw} GB/s peak` }))} />
        <div className="text-[11px] text-faint">Architectures from each model&apos;s Hugging Face config.json. Bandwidths are approximate peak spec-sheet values; sustained bandwidth is lower, so real speeds land below the ceiling. Ignores activations and runtime overhead.</div>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Card className="p-3"><div className="text-[11px] text-muted">Weights</div><div className="text-xl font-semibold">{fmtGiB(weightBytes)}</div></Card>
          <Card className="p-3"><div className="text-[11px] text-muted">KV per token</div><div className="text-xl font-semibold">{(kvPerToken / 1024).toFixed(0)} KiB</div></Card>
          <Card className="p-3"><div className="text-[11px] text-muted">KV cache, all sequences</div><div className="text-xl font-semibold">{fmtGiB(kvTotal)}</div></Card>
          <Card className="p-3"><div className="text-[11px] text-muted">Total memory</div><div className="text-xl font-semibold">{fmtGiB(total)}</div></Card>
        </div>
        <div>
          <div className="mb-1 flex justify-between text-[11.5px] text-muted"><span>Weights</span><span>KV cache: {(kvShare * 100).toFixed(0)}%</span></div>
          <div className="flex h-3 gap-[2px] overflow-hidden rounded-full" role="img" aria-label={`Memory split: weights ${(100 - kvShare * 100).toFixed(0)}%, KV cache ${(kvShare * 100).toFixed(0)}%`}>
            <div className="bg-model" style={{ width: `${(1 - kvShare) * 100}%` }} title={`Weights ${fmtGiB(weightBytes)}`} />
            <div className="bg-tool" style={{ width: `${kvShare * 100}%` }} title={`KV cache ${fmtGiB(kvTotal)}`} />
          </div>
        </div>
        <Card className="p-4">
          <div className="text-[12px] text-muted">Batch-1 decode ceiling on {HW[hw].label}</div>
          <div className="text-4xl font-semibold tracking-tight">{ceiling >= 10 ? ceiling.toFixed(0) : ceiling.toFixed(1)} <span className="text-base font-normal text-muted">tokens/s</span></div>
          <div className="mt-1 font-mono text-[11px] text-muted">{HW[hw].bw} GB/s ÷ ({fmtGiB(activeBytes)}{activeParams < m.params ? " active" : ""} + {fmtGiB(kvPerSeq)} per token)</div>
          {activeParams < m.params && <div className="mt-1 text-[11.5px] text-muted">MoE: memory holds all {m.params}B parameters, but each token reads only ~{activeParams}B, so it decodes like a {activeParams}B dense model, if it fits in memory.</div>}
        </Card>
        <div className="text-[12px] text-muted">KV formula: 2 × {m.layers} layers × {m.kvHeads} KV heads × {m.headDim} dims × {kvBits / 8} bytes = {(kvPerToken / 1024).toFixed(0)} KiB per token. Try 128K context or 16 sequences: the KV cache, not the weights, becomes the memory problem. Halve the weight bits and watch the ceiling roughly double.</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ speculative decoding

/** Expected tokens per target forward pass and wall-clock speedup (Leviathan et al. 2022). */
function spec(alpha: number, gamma: number, c: number) {
  const a = Math.min(alpha, 0.999);
  const tokens = (1 - a ** (gamma + 1)) / (1 - a);
  return { tokens, speedup: tokens / (gamma * c + 1) };
}

export function SpecDecodeWidget() {
  const [alpha, setAlpha] = useState(0.8);
  const [gamma, setGamma] = useState(4);
  const [c, setC] = useState(0.05);
  const cur = spec(alpha, gamma, c);
  const sweep = Array.from({ length: 10 }, (_, i) => ({ g: i + 1, ...spec(alpha, i + 1, c) }));
  const best = sweep.reduce((b, x) => (x.speedup > b.speedup ? x : b), sweep[0]);
  const maxS = Math.max(...sweep.map((x) => x.speedup), 1);

  const slider = (label: string, v: number, set: (n: number) => void, min: number, max: number, step: number, fmt: (n: number) => string, hint: string) => (
    <label className="block text-[12px] text-muted">
      <div className="flex justify-between"><span>{label}</span><span className="font-mono text-ink">{fmt(v)}</span></div>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => set(+e.target.value)} className="mt-1 w-full accent-[var(--color-accent)]" />
      <div className="text-[11px] text-faint">{hint}</div>
    </label>
  );

  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-4">
        {slider("Acceptance rate α", alpha, setAlpha, 0.1, 0.95, 0.01, (n) => n.toFixed(2), "Chance each drafted token is accepted. High for quote-heavy RAG answers with n-gram drafting.")}
        {slider("Draft length γ", gamma, setGamma, 1, 10, 1, (n) => String(n), "Tokens drafted per round. llama.cpp's default is 3.")}
        {slider("Draft cost c", c, setC, 0, 0.5, 0.01, (n) => n.toFixed(2), "Drafter time per token ÷ target time per token. ≈0 for n-gram lookup; 0.05–0.2 for a small draft model.")}
        <div className="text-[11px] text-faint">Formulas from Leviathan et al. (arXiv 2211.17192). Assumes spare compute (low batch): at high concurrency verification competes with batching and real gains shrink. Only decode gets faster, so if prefill dominates your latency the end-to-end gain is smaller.</div>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Card className="p-3"><div className="text-[11px] text-muted">Tokens per target pass</div><div className="text-2xl font-semibold">{cur.tokens.toFixed(2)}</div>
            <div className="font-mono text-[10.5px] text-muted">(1 − α^(γ+1)) ÷ (1 − α)</div></Card>
          <Card className="p-3"><div className="text-[11px] text-muted">Decode speedup</div><div className={cn("text-2xl font-semibold", cur.speedup < 1 && "text-danger")}>{cur.speedup.toFixed(2)}×</div>
            <div className="font-mono text-[10.5px] text-muted">tokens ÷ (γc + 1)</div></Card>
        </div>
        <div>
          <div className="mb-2 text-[12px] text-muted">Speedup by draft length at α = {alpha.toFixed(2)}, c = {c.toFixed(2)} (best: γ = {best.g}, {best.speedup.toFixed(2)}×)</div>
          <div className="flex h-36 items-end gap-[2px] border-b border-line" role="img" aria-label={`Speedup for draft lengths 1 to 10; best is ${best.speedup.toFixed(2)}x at draft length ${best.g}`}>
            {sweep.map((x) => (
              <div key={x.g} className="group relative flex flex-1 flex-col items-center justify-end" style={{ height: "100%" }}>
                <div className="pointer-events-none absolute -top-1 hidden -translate-y-full rounded bg-ink px-1.5 py-0.5 font-mono text-[10.5px] text-surface group-hover:block">γ={x.g}: {x.speedup.toFixed(2)}×</div>
                <div className={cn("w-full rounded-t", x.g === gamma ? "bg-accent" : "bg-accent/35")} style={{ height: `${(x.speedup / maxS) * 100}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-[2px]">{sweep.map((x) => <div key={x.g} className="flex-1 text-center font-mono text-[10.5px] text-muted">{x.g}</div>)}</div>
          <div className="mt-1 text-center text-[11px] text-faint">Draft length γ (selected bar highlighted)</div>
        </div>
        <div className="text-[12px] text-muted">Drop α from 0.8 to 0.5 and the gain largely disappears: acceptance rate is everything. Raise c and long drafts start costing more than they save.</div>
      </div>
    </div>
  );
}
