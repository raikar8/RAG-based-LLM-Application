"use client";

import { useMemo, useState } from "react";
import { Play } from "lucide-react";
import { api, errMsg } from "@/lib/api";
import { Button, Card, cn, Segmented } from "@/components/ui";

// Interactive widgets for the course lessons. Two call the backend (real tokenizer, real embedder);
// the rest are pure arithmetic over the formulas taught in the lesson, with their inputs on screen.

const field = "w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm font-mono outline-none focus:border-accent";

function Num({ label, value, set, step = 1, suffix, min = 0, max }: { label: string; value: number; set: (n: number) => void; step?: number; suffix?: string; min?: number; max?: number }) {
  return (
    <label className="text-[12px] text-muted">{label}
      <div className="mt-1 flex items-center gap-1">
        <input type="number" step={step} min={min} max={max} value={value}
          onChange={(e) => { const n = +e.target.value; set(Math.min(max ?? Infinity, Math.max(min, Number.isFinite(n) ? n : min))); }} className={field} />
        {suffix && <span className="shrink-0 text-[11px]">{suffix}</span>}
      </div>
    </label>
  );
}

function Slider({ label, value, set, min, max, step, fmt, hint }: { label: string; value: number; set: (n: number) => void; min: number; max: number; step: number; fmt: (n: number) => string; hint?: string }) {
  return (
    <label className="block text-[12px] text-muted">
      <div className="flex justify-between"><span>{label}</span><span className="font-mono text-ink">{fmt(value)}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(+e.target.value)} className="mt-1 w-full accent-[var(--color-accent)]" />
      {hint && <div className="text-[11px] text-faint">{hint}</div>}
    </label>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "danger" | "ok" }) {
  return (
    <Card className="p-3">
      <div className="text-[11px] text-muted">{label}</div>
      <div className={cn("text-xl font-semibold", tone === "danger" && "text-danger", tone === "ok" && "text-ok")}>{value}</div>
      {sub && <div className="font-mono text-[10.5px] text-muted">{sub}</div>}
    </Card>
  );
}

/** Single-series vertical bars with a hover label; `hi` marks the selected bar. */
function Bars({ data, hi, unit = "", label }: { data: { x: string; y: number }[]; hi?: string; unit?: string; label: string }) {
  const max = Math.max(...data.map((d) => d.y), 1e-9);
  return (
    <div>
      <div className="flex h-32 items-end gap-[2px] border-b border-line" role="img" aria-label={label}>
        {data.map((d) => (
          <div key={d.x} className="group relative flex h-full flex-1 flex-col justify-end">
            <div className="pointer-events-none absolute left-1/2 top-0 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded bg-ink px-1.5 py-0.5 font-mono text-[10.5px] text-surface group-hover:block">{d.x}: {fmtNum(d.y)}{unit}</div>
            <div className={cn("w-full rounded-t", d.x === hi ? "bg-accent" : "bg-accent/35")} style={{ height: `${Math.max(1, (d.y / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px]">{data.map((d) => <div key={d.x} className="flex-1 truncate text-center font-mono text-[10px] text-muted">{d.x}</div>)}</div>
    </div>
  );
}

function fmtNum(n: number) {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (a >= 1e4) return (n / 1e3).toFixed(0) + "k";
  if (a >= 100) return n.toFixed(0);
  if (a >= 1) return n.toFixed(2);
  return n.toFixed(3);
}
const GB = 1e9;
const fmtGB = (b: number) => (b / GB >= 100 ? (b / GB).toFixed(0) : (b / GB).toFixed(1)) + " GB";

// ------------------------------------------------------------------ tokenizer (live)

const TOKEN_TONES = ["bg-guide-soft", "bg-tool-soft", "bg-model-soft", "bg-sensor-soft", "bg-accent-soft"];

export function TokenizerWidget() {
  const [text, setText] = useState("Retrieval-augmented generation (RAG) grounds answers in your documents. Tokenizers split 'unbelievably' into sub-words; numbers like 3.14159 and code like x_i^2 fragment more.");
  const [res, setRes] = useState<Awaited<ReturnType<typeof api.labTokenize>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setErr(null);
    try { setRes(await api.labTokenize(text)); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000} className={cn(field, "font-sans")} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={run} loading={busy} icon={<Play size={14} />}>Tokenize</Button>
        {["The Transformer uses multi-head attention.", "Die Katze sitzt auf der Matte.", "def f(x): return x**2  # square", "日本語の文章もトークンに分かれます。"].map((ex) => (
          <button key={ex} type="button" onClick={() => setText(ex)} className="rounded-md border border-line px-2 py-1 text-[11.5px] text-muted hover:text-ink">{ex.slice(0, 26)}…</button>
        ))}
      </div>
      {err && <div className="text-sm text-danger">{err} (the backend API must be running).</div>}
      {res && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Tokens" value={String(res.ids.length)} />
            <Stat label="Characters per token" value={(res.chars / Math.max(1, res.ids.length)).toFixed(2)} />
            <Stat label="Tokens per word" value={(res.ids.length / Math.max(1, res.words)).toFixed(2)} />
            <Stat label="Vocabulary size" value={res.vocab_size.toLocaleString()} />
          </div>
          <div className="flex flex-wrap gap-[3px] rounded-lg bg-surface-2 p-3 font-mono text-[12.5px]">
            {res.pieces.map((p, i) => (
              <span key={i} title={`id ${res.ids[i]}`} className={cn("rounded px-1 py-0.5 whitespace-pre", TOKEN_TONES[i % TOKEN_TONES.length])}>{p.replace(/ /g, "·") || "∅"}</span>
            ))}
          </div>
          <div className="text-[11.5px] text-muted">Tokenizer: <span className="font-mono">{res.tokenizer}</span> (the one this app uses to count chunk tokens). A dot (·) marks a leading space, which is part of the token. Hover a piece for its vocabulary id: that integer is all the model ever sees, until the embedding table turns it into a vector.</div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ positional encodings

export function PositionalWidget() {
  const [mode, setMode] = useState<"rope" | "sin">("rope");
  return (
    <div className="space-y-4">
      <Segmented value={mode} onChange={setMode} size="sm" options={[{ value: "rope", label: "RoPE: rotation and relative distance" }, { value: "sin", label: "Sinusoidal: the original Transformer" }]} />
      {mode === "rope" ? <RopePanel /> : <SinusoidPanel />}
    </div>
  );
}

function RopePanel() {
  const d = 64; // head dimension: 32 rotating pairs
  const [m, setM] = useState(12);
  const [n, setN] = useState(5);
  const [pair, setPair] = useState(4);
  const theta = (i: number) => Math.pow(10000, (-2 * i) / d);
  const angQ = m * theta(pair), angK = n * theta(pair);
  // Score of identical all-ones q and k across every pair: depends only on (m - n).
  const score = (dist: number) => Array.from({ length: d / 2 }, (_, i) => Math.cos(dist * theta(i))).reduce((a, b) => a + b, 0);
  const curve = Array.from({ length: 33 }, (_, j) => ({ x: String(j * 8), y: score(j * 8) }));
  const R = 70, cx = 90, cy = 90;
  const pt = (a: number) => [cx + R * Math.cos(a), cy - R * Math.sin(a)];
  const [qx, qy] = pt(angQ), [kx, ky] = pt(angK);
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-3">
        <Slider label="Query position m" value={m} set={setM} min={0} max={128} step={1} fmt={String} />
        <Slider label="Key position n" value={n} set={setN} min={0} max={128} step={1} fmt={String} />
        <Slider label="Dimension pair i (of 32)" value={pair} set={setPair} min={0} max={31} step={1} fmt={(x) => `${x} · θ = ${theta(x).toExponential(2)}`} hint="Low pairs rotate fast (fine position), high pairs rotate slowly (coarse position)." />
        <div className="flex gap-2">
          <Button size="sm" onClick={() => { setM(Math.min(128, m + 10)); setN(Math.min(128, n + 10)); }}>Shift both by +10</Button>
          <Button size="sm" variant="ghost" onClick={() => { setM(12); setN(5); }}>Reset</Button>
        </div>
        <div className="text-[12px] text-muted">RoPE rotates each 2-D pair of the query by angle m·θᵢ and of the key by n·θᵢ. Their dot product then depends on the <strong>difference</strong> (m − n) only. Shift both positions and the angle between them, and so the attention score, stays the same.</div>
      </div>
      <div className="space-y-3">
        <div className="flex items-center gap-4">
          <svg viewBox="0 0 180 180" className="h-44 w-44 shrink-0" role="img" aria-label={`Query rotated to ${(angQ % (2 * Math.PI)).toFixed(2)} radians, key to ${(angK % (2 * Math.PI)).toFixed(2)} radians`}>
            <circle cx={cx} cy={cy} r={R} fill="none" stroke="var(--color-line)" strokeWidth="1.5" />
            <line x1={cx} y1={cy} x2={qx} y2={qy} stroke="var(--color-accent)" strokeWidth="2.5" strokeLinecap="round" />
            <line x1={cx} y1={cy} x2={kx} y2={ky} stroke="var(--color-model)" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx={qx} cy={qy} r="5" fill="var(--color-accent)" stroke="var(--color-surface)" strokeWidth="2" />
            <circle cx={kx} cy={ky} r="5" fill="var(--color-model)" stroke="var(--color-surface)" strokeWidth="2" />
            <text x={qx + (qx > cx ? 8 : -26)} y={qy} fontSize="11" fill="var(--color-ink)">q·m</text>
            <text x={kx + (kx > cx ? 8 : -26)} y={ky + 12} fontSize="11" fill="var(--color-ink)">k·n</text>
          </svg>
          <div className="space-y-2">
            <Stat label="Angle between q and k (this pair)" value={`${(((m - n) * theta(pair)) % (2 * Math.PI)).toFixed(2)} rad`} sub="(m − n) · θᵢ" />
            <Stat label="Score, all 32 pairs (q = k = 1s)" value={score(m - n).toFixed(2)} sub={`depends only on m − n = ${m - n}`} />
          </div>
        </div>
        <div>
          <div className="mb-1 text-[12px] text-muted">Score vs distance |m − n|: RoPE&apos;s built-in decay (max 32 at distance 0)</div>
          <Bars data={curve} label="Attention score of identical vectors as relative distance grows" />
          <div className="mt-1 text-center text-[11px] text-faint">Relative distance (tokens)</div>
        </div>
      </div>
    </div>
  );
}

function SinusoidPanel() {
  const P = 48, D = 32;
  const pe = (pos: number, i: number) => (i % 2 === 0 ? Math.sin(pos / Math.pow(10000, i / D)) : Math.cos(pos / Math.pow(10000, (i - 1) / D)));
  const [hover, setHover] = useState<[number, number] | null>(null);
  const cell = 9;
  return (
    <div className="grid gap-5 md:grid-cols-[auto_1fr]">
      <svg viewBox={`0 0 ${D * cell} ${P * cell}`} className="h-[432px] w-[288px] max-w-full rounded border border-line" role="img" aria-label="Heat map of sinusoidal position encodings: positions down, dimensions across">
        {Array.from({ length: P }, (_, p) => Array.from({ length: D }, (_, i) => {
          const v = pe(p, i);
          return <rect key={`${p}-${i}`} x={i * cell} y={p * cell} width={cell - 0.5} height={cell - 0.5}
            fill={v >= 0 ? "var(--color-accent)" : "var(--color-model)"} fillOpacity={0.12 + 0.88 * Math.abs(v)}
            onMouseEnter={() => setHover([p, i])} onMouseLeave={() => setHover(null)} />;
        }))}
      </svg>
      <div className="space-y-3 text-[12.5px] text-muted">
        <div className="font-mono text-[12px] text-ink">PE(pos, 2i) = sin(pos / 10000^(2i/d)) · PE(pos, 2i+1) = cos(pos / 10000^(2i/d))</div>
        <div>Rows are positions 0–{P - 1}, columns are the first {D} dimensions. Left columns oscillate quickly, right columns slowly: every position gets a unique pattern, like the hands of a clock at different speeds. The vector is <strong>added</strong> to the token embedding before the first layer.</div>
        <div>Colour: accent = positive, purple = negative, stronger = larger magnitude.</div>
        {hover && <Card className="p-3 font-mono text-[12px]">position {hover[0]}, dimension {hover[1]}: {pe(hover[0], hover[1]).toFixed(3)}</Card>}
        <div>Weakness: models trained on short sequences extrapolate poorly to unseen positions. RoPE (rotate, relative), ALiBi (a distance penalty on attention scores) and YaRN (stretch RoPE frequencies) are the fixes the lesson walks through.</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ embeddings lab (live)

type Quant = "float" | "int8" | "binary";
type Metric = "cosine" | "dot" | "l2";

function prepVec(v: number[], dims: number, q: Quant): number[] {
  let x = v.slice(0, dims);
  const norm = Math.hypot(...x) || 1;
  x = x.map((a) => a / norm); // re-normalise after truncation (Matryoshka style)
  if (q === "int8") {
    const s = Math.max(...x.map(Math.abs)) / 127 || 1;
    x = x.map((a) => Math.round(a / s) * s);
  } else if (q === "binary") {
    x = x.map((a) => (a >= 0 ? 1 : -1));
  }
  return x;
}
function sim(a: number[], b: number[], metric: Metric): number {
  const dot = a.reduce((s, ai, i) => s + ai * b[i], 0);
  if (metric === "dot") return dot;
  if (metric === "l2") return -Math.hypot(...a.map((ai, i) => ai - b[i]));
  return dot / ((Math.hypot(...a) * Math.hypot(...b)) || 1);
}

export function EmbedLabWidget() {
  const [texts, setTexts] = useState([
    "How does the model attend to earlier tokens?",
    "Self-attention lets each token look at every previous token.",
    "LoRA adds trainable low-rank matrices to frozen weights.",
    "Fine-tuning with low-rank adapters keeps the base model frozen.",
    "The cafeteria serves pasta on Fridays.",
  ]);
  const [vecs, setVecs] = useState<number[][] | null>(null);
  const [meta, setMeta] = useState<{ model: string; dim: number; ms: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dims, setDims] = useState(0);
  const [quant, setQuant] = useState<Quant>("float");
  const [metric, setMetric] = useState<Metric>("cosine");

  const run = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.labEmbed(texts.filter((t) => t.trim()));
      setVecs(r.vectors); setMeta({ model: r.model, dim: r.dim, ms: r.ms }); setDims(r.dim);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const full = useMemo(() => vecs?.map((v) => prepVec(v, v.length, "float")), [vecs]);
  const cur = useMemo(() => vecs?.map((v) => prepVec(v, dims || v.length, quant)), [vecs, dims, quant]);
  const matrix = cur?.map((a) => cur.map((b) => sim(a, b, metric)));
  const nearest = (vs: number[][] | undefined, i: number) => {
    if (!vs) return -1;
    let best = -1, bs = -Infinity;
    vs.forEach((v, j) => { if (j !== i) { const s = sim(vs[i], v, "cosine"); if (s > bs) { bs = s; best = j; } } });
    return best;
  };
  const kept = full && cur ? full.filter((_, i) => nearest(full, i) === nearest(cur, i)).length : 0;
  const off = matrix ? matrix.flatMap((r, i) => r.filter((_, j) => j !== i)) : [];
  const lo = off.length ? Math.min(...off) : 0, hi = off.length ? Math.max(...off) : 1;
  const bytes = (dims || meta?.dim || 0) * (quant === "float" ? 4 : quant === "int8" ? 1 : 1 / 8);
  const dimOptions = meta ? [meta.dim, 512, 256, 128, 64, 32].filter((x, i, a) => x <= meta.dim && a.indexOf(x) === i) : [];

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        {texts.map((t, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-5 shrink-0 font-mono text-[11px] text-muted">{i + 1}</span>
            <input value={t} maxLength={500} onChange={(e) => setTexts(texts.map((x, j) => (j === i ? e.target.value : x)))} className={cn(field, "font-sans")} />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={run} loading={busy} icon={<Play size={14} />}>Embed with the app&apos;s model</Button>
        {texts.length < 8 && <Button size="sm" variant="ghost" onClick={() => setTexts([...texts, ""])}>Add sentence</Button>}
        {texts.length > 2 && <Button size="sm" variant="ghost" onClick={() => setTexts(texts.slice(0, -1))}>Remove last</Button>}
      </div>
      {err && <div className="text-sm text-danger">{err} (needs the backend API and the embedding server running).</div>}
      {meta && matrix && (
        <div className="grid gap-5 md:grid-cols-[1fr_auto]">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Segmented value={String(dims)} onChange={(v) => setDims(+v)} size="sm" options={dimOptions.map((x) => ({ value: String(x), label: `${x}d` }))} />
              <Segmented value={quant} onChange={setQuant} size="sm" options={[{ value: "float", label: "float32" }, { value: "int8", label: "int8" }, { value: "binary", label: "binary" }]} />
              <Segmented value={metric} onChange={setMetric} size="sm" options={[{ value: "cosine", label: "cosine" }, { value: "dot", label: "dot" }, { value: "l2", label: "−L2" }]} />
            </div>
            <div className="overflow-x-auto">
              <table className="text-[12px]">
                <thead><tr><th />{matrix.map((_, j) => <th key={j} className="px-1 font-mono font-normal text-muted">{j + 1}</th>)}</tr></thead>
                <tbody>
                  {matrix.map((row, i) => (
                    <tr key={i}>
                      <td className="pr-2 font-mono text-muted">{i + 1}</td>
                      {row.map((v, j) => {
                        const t = i === j ? 0 : (v - lo) / ((hi - lo) || 1);
                        return <td key={j} title={`${i + 1} vs ${j + 1}: ${v.toFixed(3)}`} className="h-9 w-14 border border-surface text-center font-mono"
                          style={{ background: i === j ? "var(--color-surface-2)" : `color-mix(in oklab, var(--color-accent) ${Math.round(12 + t * 78)}%, var(--color-surface))`, color: t > 0.6 ? "var(--color-surface)" : "var(--color-ink)" }}>
                          {i === j ? "—" : v.toFixed(2)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-[11.5px] text-muted">Darker = more similar (scaled to this matrix&apos;s off-diagonal range). Paraphrases (1–2, 3–4) should be darker than the unrelated sentence. With unit-length vectors, cosine and dot product rank identically, and −L2 orders the same way too.</div>
          </div>
          <div className="w-full space-y-2 md:w-56">
            <Stat label="Model · full dimension" value={`${meta.dim}d`} sub={meta.model} />
            <Stat label="Storage per vector" value={bytes >= 1 ? `${bytes.toFixed(0)} B` : `${bytes.toFixed(2)} B`} sub={(() => { const r = (meta.dim * 4) / Math.max(bytes, 1e-9); return r < 1.05 ? "full float32 size" : `${r.toFixed(0)}× smaller than full float32`; })()} />
            <Stat label="Nearest neighbour unchanged" value={`${kept} / ${matrix.length}`} sub="vs full-precision vectors" tone={kept === matrix.length ? "ok" : "danger"} />
          </div>
        </div>
      )}
      {meta && <div className="text-[11.5px] text-faint">Truncation keeps the first N dimensions and re-normalises. It works well only for Matryoshka-trained embedders, so watch whether nearest neighbours change. int8 is per-vector absmax scaling; binary keeps the sign of each dimension (1 bit). Embedded in {meta.ms} ms.</div>}
    </div>
  );
}

// ------------------------------------------------------------------ attention KV comparison

export function AttentionKvWidget() {
  const [layers, setLayers] = useState(32);
  const [qHeads, setQHeads] = useState(32);
  const [headDim, setHeadDim] = useState(128);
  const [kvHeads, setKvHeads] = useState(8);
  const [ctx, setCtx] = useState(32768);
  const [latent, setLatent] = useState(576);
  const bytes = 2; // FP16
  const perTok = {
    MHA: 2 * layers * qHeads * headDim * bytes,
    GQA: 2 * layers * kvHeads * headDim * bytes,
    MQA: 2 * layers * 1 * headDim * bytes,
    MLA: layers * latent * bytes, // one compressed latent per layer (K and V share it)
  };
  const data = (Object.keys(perTok) as (keyof typeof perTok)[]).map((k) => ({ x: k, y: (perTok[k] * ctx) / GB }));
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="grid grid-cols-2 content-start gap-3">
        <Num label="Layers" value={layers} set={setLayers} min={1} />
        <Num label="Query heads" value={qHeads} set={setQHeads} min={1} />
        <Num label="Head dimension" value={headDim} set={setHeadDim} min={1} />
        <Num label="GQA KV heads" value={kvHeads} set={(n) => setKvHeads(Math.max(1, Math.min(qHeads, n)))} min={1} />
        <Num label="Context" value={ctx} step={1024} set={setCtx} suffix="tokens" />
        <Num label="MLA latent per layer" value={latent} set={setLatent} min={1} suffix="values" />
        <div className="col-span-2 text-[11px] text-faint">Defaults: Llama 3.1 8B shape (32 layers, 32 query heads, 8 KV heads, head dim 128). MLA latent 576 = 512 compressed KV + 64 decoupled RoPE dims, as in DeepSeek-V2/V3 configs; applying it to an 8B shape is illustrative. FP16 entries.</div>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(perTok) as (keyof typeof perTok)[]).map((k) => (
            <Stat key={k} label={`${k} per token`} value={`${(perTok[k] / 1024).toFixed(perTok[k] < 10240 ? 1 : 0)} KiB`} sub={`${(perTok.MHA / perTok[k]).toFixed(1)}× smaller than MHA`} />
          ))}
        </div>
        <div className="text-[12px] text-muted">KV cache for one {ctx.toLocaleString()}-token sequence (GB)</div>
        <Bars data={data} hi="GQA" unit=" GB" label="KV cache size by attention type" />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ quantization playground

function gaussians(n: number, seed: number) {
  let s = seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s + 0.5) / 4294967296; };
  return Array.from({ length: n }, () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd()));
}
const W = gaussians(1024, 7).map((x) => x * 0.02);
const OUTLIER_IDX = [37, 611];

function quantErr(w: number[], bits: number, block: number) {
  const qmax = 2 ** (bits - 1) - 1;
  let se = 0, sig = 0, zeros = 0;
  for (let b = 0; b < w.length; b += block) {
    const blk = w.slice(b, b + block);
    const scale = Math.max(...blk.map(Math.abs)) / qmax || 1;
    for (const x of blk) {
      const q = Math.max(-qmax - 1, Math.min(qmax, Math.round(x / scale)));
      if (q === 0 && x !== 0) zeros++;
      se += (x - q * scale) ** 2; sig += x * x;
    }
  }
  return { rel: Math.sqrt(se / sig), snr: 10 * Math.log10(sig / (se || 1e-30)), zeroFrac: zeros / w.length };
}

export function QuantizeWidget() {
  const [bits, setBits] = useState(4);
  const [block, setBlock] = useState(32);
  const [outliers, setOutliers] = useState(true);
  const w = useMemo(() => W.map((x, i) => (outliers && OUTLIER_IDX.includes(i) ? 0.4 : x)), [outliers]);
  const cur = quantErr(w, bits, block);
  const sweep = [2, 3, 4, 5, 6, 8].map((b) => ({ x: `${b}-bit`, y: quantErr(w, b, block).rel * 100 }));
  const bpw = bits + (block < w.length ? 16 / block : 0); // + one FP16 scale per block
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-4">
        <Slider label="Bits per weight" value={bits} set={setBits} min={2} max={8} step={1} fmt={(x) => `${x}-bit · ${2 ** x} levels`} />
        <div className="space-y-1 text-[12px] text-muted">Block size (weights sharing one scale)
          <div><Segmented value={String(block)} onChange={(v) => setBlock(+v)} size="sm" options={[{ value: "32", label: "32" }, { value: "128", label: "128" }, { value: "1024", label: "whole tensor" }]} /></div>
        </div>
        <label className="flex items-center gap-2 text-[12.5px] text-ink">
          <input type="checkbox" checked={outliers} onChange={(e) => setOutliers(e.target.checked)} className="accent-[var(--color-accent)]" />
          Include 2 outlier weights (20× the typical size)
        </label>
        <div className="text-[12px] text-muted">Symmetric absmax quantization: each block&apos;s largest weight sets the scale, every weight is rounded to the nearest of 2^bits levels. One outlier stretches its block&apos;s scale, so small weights round to zero. Small blocks contain the damage, which is why llama.cpp&apos;s k-quants and GPTQ/AWQ group weights into small blocks with their own scales, and why AWQ protects salient channels.</div>
        <div className="text-[11px] text-faint">1,024 synthetic Gaussian weights (fixed seed), not a real layer. Real models have heavier-tailed weights and activation outliers, so measure quality on your own evals.</div>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Relative error" value={`${(cur.rel * 100).toFixed(1)}%`} sub="RMSE ÷ RMS" tone={cur.rel > 0.2 ? "danger" : undefined} />
          <Stat label="Signal-to-noise" value={`${cur.snr.toFixed(1)} dB`} />
          <Stat label="Rounded to zero" value={`${(cur.zeroFrac * 100).toFixed(0)}%`} tone={cur.zeroFrac > 0.3 ? "danger" : undefined} />
        </div>
        <Stat label="Effective bits per weight (incl. FP16 scales)" value={bpw.toFixed(2)} sub={`${(16 / bpw).toFixed(1)}× smaller than FP16`} />
        <div className="text-[12px] text-muted">Relative error by bit width, block size {block === 1024 ? "whole tensor" : block}</div>
        <Bars data={sweep} hi={`${bits}-bit`} unit="%" label="Quantization error by bit width" />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ LoRA calculator

export function LoraWidget() {
  const [d, setD] = useState(4096);
  const [ff, setFf] = useState(14336);
  const [layers, setLayers] = useState(32);
  const [kvDim, setKvDim] = useState(1024);
  const [base, setBase] = useState(8.03);
  const [r, setR] = useState(16);
  const [targets, setTargets] = useState<Record<string, boolean>>({ q: true, k: true, v: true, o: true, gate: true, up: true, down: true });
  const shapes: Record<string, [number, number]> = { q: [d, d], k: [d, kvDim], v: [d, kvDim], o: [d, d], gate: [d, ff], up: [d, ff], down: [ff, d] };
  const perLayer = Object.entries(shapes).filter(([k]) => targets[k]).reduce((s, [, [i, o]]) => s + r * (i + o), 0);
  const trainable = perLayer * layers;
  const baseP = base * 1e9;
  const mem = {
    "Full FT (16 B/param)": baseP * 16,
    "LoRA (BF16 base)": baseP * 2 + trainable * 16,
    "QLoRA (4-bit base)": baseP * 0.5625 + trainable * 16,
  };
  const memData = Object.entries(mem).map(([k, v]) => ({ x: k.split(" (")[0], y: v / GB }));
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-3">
        <Slider label="Rank r" value={Math.log2(r)} set={(x) => setR(2 ** x)} min={0} max={8} step={1} fmt={() => String(r)} hint="ΔW = B·A with A: r × in, B: out × r. Parameters per matrix = r · (in + out)." />
        <div className="text-[12px] text-muted">Target modules</div>
        <div className="flex flex-wrap gap-1.5">
          {Object.keys(shapes).map((k) => (
            <button key={k} type="button" onClick={() => setTargets({ ...targets, [k]: !targets[k] })}
              className={cn("rounded-md border px-2 py-1 font-mono text-[12px]", targets[k] ? "border-accent bg-accent-soft text-accent-text" : "border-line text-muted")}>{k}_proj</button>
          ))}
          <button type="button" onClick={() => setTargets({ q: true, k: false, v: true, o: false, gate: false, up: false, down: false })} className="rounded-md px-2 py-1 text-[11.5px] text-muted underline">original LoRA (q, v)</button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Num label="Hidden size" value={d} set={setD} min={1} />
          <Num label="MLP size" value={ff} set={setFf} min={1} />
          <Num label="Layers" value={layers} set={setLayers} min={1} />
          <Num label="K/V projection width" value={kvDim} set={setKvDim} min={1} />
          <Num label="Base parameters" value={base} step={0.1} set={setBase} suffix="B" />
        </div>
        <div className="text-[11px] text-faint">Defaults: Llama 3.1 8B (config.json: hidden 4096, MLP 14336, 32 layers, 8 KV heads × 128 = 1024). Memory excludes activations, which grow with batch and sequence length. QLoRA base ≈ 4.5 bits/param incl. quantization constants.</div>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Trainable parameters" value={fmtNum(trainable)} sub={`${((trainable / baseP) * 100).toFixed(3)}% of the base`} />
          <Stat label="Adapter file (BF16)" value={`${((trainable * 2) / 1e6).toFixed(0)} MB`} sub={`vs ${fmtGB(baseP * 2)} for the full model`} />
        </div>
        <div className="text-[12px] text-muted">Training memory before activations (GB)</div>
        <Bars data={memData} hi="QLoRA" unit=" GB" label="Training memory: full fine-tuning vs LoRA vs QLoRA" />
        <div className="text-[12px] text-muted">2026 defaults: target all layers, especially the MLP (gate, up, down); learning rate about 10× the full fine-tuning rate. Merge B·A into W after training and inference costs nothing extra.</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ RAG latency budget

const LAT_PRESETS = {
  laptop: { label: "This laptop (CPU, measured)", sys: 250, k: 5, chunk: 340, q: 30, hist: 0, prefill: 50, out: 150, decode: 25, fixed: 3.4 },
  gpu: { label: "GPU server (illustrative)", sys: 250, k: 5, chunk: 340, q: 30, hist: 0, prefill: 4000, out: 150, decode: 60, fixed: 0.6 },
};

export function LatencyBudgetWidget() {
  const [p, setP] = useState({ ...LAT_PRESETS.laptop });
  const [preset, setPreset] = useState<keyof typeof LAT_PRESETS>("laptop");
  const set = (k: keyof typeof p) => (n: number) => setP({ ...p, [k]: n });
  const ctxTok = p.k * p.chunk;
  const promptTok = p.sys + ctxTok + p.q + p.hist;
  const prefillS = promptTok / Math.max(p.prefill, 1e-9);
  const decodeS = p.out / Math.max(p.decode, 1e-9);
  const ttft = p.fixed + prefillS;
  const total = ttft + decodeS;
  const seg = [
    { k: "Guards + retrieval + rerank", v: p.fixed, c: "bg-tool" },
    { k: "Prefill", v: prefillS, c: "bg-model" },
    { k: "Decode", v: decodeS, c: "bg-sensor" },
  ];
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-3">
        <Segmented value={preset} onChange={(v) => { setPreset(v); setP({ ...LAT_PRESETS[v] }); }} size="sm" options={Object.entries(LAT_PRESETS).map(([k, v]) => ({ value: k as keyof typeof LAT_PRESETS, label: v.label }))} />
        <Slider label="Passages passed to the model (top-k)" value={p.k} set={set("k")} min={1} max={15} step={1} fmt={String} />
        <Slider label="Tokens per chunk" value={p.chunk} set={set("chunk")} min={100} max={1000} step={20} fmt={String} />
        <div className="grid grid-cols-2 gap-3">
          <Num label="System prompt" value={p.sys} set={set("sys")} suffix="tok" />
          <Num label="Chat history" value={p.hist} set={set("hist")} suffix="tok" />
          <Num label="Prefill speed" value={p.prefill} set={set("prefill")} suffix="tok/s" min={1} />
          <Num label="Decode speed" value={p.decode} set={set("decode")} suffix="tok/s" min={1} />
          <Num label="Answer length" value={p.out} set={set("out")} suffix="tok" />
          <Num label="Fixed stages" value={p.fixed} step={0.1} set={set("fixed")} suffix="s" />
        </div>
        <div className="text-[11px] text-faint">Laptop preset: prefill ~50 tok/s and fixed stages (input guard 0.87 s + retrieval 0.47 s + rerank 2.07 s) measured in this project; decode speed and answer length are estimates. The GPU preset is illustrative, not measured. Ignores the output guard and grounding check after generation.</div>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Prompt tokens" value={promptTok.toLocaleString()} sub={`${ctxTok.toLocaleString()} from passages`} />
          <Stat label="Time to first token" value={`${ttft.toFixed(1)} s`} />
          <Stat label="Full answer" value={`${total.toFixed(1)} s`} />
        </div>
        <div>
          <div className="flex h-6 gap-[2px] overflow-hidden rounded-md" role="img" aria-label={seg.map((s) => `${s.k} ${s.v.toFixed(1)} s`).join(", ")}>
            {seg.map((s) => <div key={s.k} className={s.c} style={{ width: `${(s.v / total) * 100}%` }} title={`${s.k}: ${s.v.toFixed(1)} s`} />)}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-muted">
            {seg.map((s) => <span key={s.k} className="flex items-center gap-1.5"><span className={cn("h-2.5 w-2.5 rounded-sm", s.c)} />{s.k} · {s.v.toFixed(1)} s</span>)}
          </div>
        </div>
        <div className="text-[12px] text-muted">Each 100 passage tokens cost <strong>{(100 / p.prefill).toFixed(2)} s</strong> before the first word on this setting. On the laptop, dropping top-k from 5 to 3 saves more time than doubling decode speed; on the GPU preset the balance flips toward decode.</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ eval statistics: kappa and pass^k

export function EvalStatsWidget() {
  const [tab, setTab] = useState<"kappa" | "passk">("kappa");
  return (
    <div className="space-y-4">
      <Segmented value={tab} onChange={setTab} size="sm" options={[{ value: "kappa", label: "Judge agreement: exact match vs Cohen's κ" }, { value: "passk", label: "pass@k vs pass^k" }]} />
      {tab === "kappa" ? <KappaPanel /> : <PassKPanel />}
    </div>
  );
}

function KappaPanel() {
  const [c, setC] = useState({ pp: 80, pf: 8, fp: 7, ff: 5 }); // judge/human: pass-pass, pass-fail, fail-pass, fail-fail
  const n = c.pp + c.pf + c.fp + c.ff || 1;
  const po = (c.pp + c.ff) / n;
  const judgeP = (c.pp + c.pf) / n, humanP = (c.pp + c.fp) / n;
  const pe = judgeP * humanP + (1 - judgeP) * (1 - humanP);
  const kappa = pe < 1 ? (po - pe) / (1 - pe) : 0;
  const band = kappa < 0.2 ? "slight" : kappa < 0.4 ? "fair" : kappa < 0.6 ? "moderate" : kappa < 0.8 ? "substantial" : "almost perfect";
  const cell = (k: keyof typeof c, label: string) => (
    <label className="text-[11.5px] text-muted">{label}<input type="number" min={0} value={c[k]} onChange={(e) => setC({ ...c, [k]: Math.max(0, Math.floor(+e.target.value || 0)) })} className={cn(field, "mt-1")} /></label>
  );
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-3">
        <div className="text-[12px] text-muted">Confusion counts: judge verdict vs human label</div>
        <div className="grid grid-cols-2 gap-2">
          {cell("pp", "Judge pass · human pass")}{cell("pf", "Judge pass · human fail")}
          {cell("fp", "Judge fail · human pass")}{cell("ff", "Judge fail · human fail")}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setC({ pp: 80, pf: 8, fp: 7, ff: 5 })}>Skewed data (mostly passes)</Button>
          <Button size="sm" onClick={() => setC({ pp: 42, pf: 8, fp: 8, ff: 42 })}>Balanced data</Button>
          <Button size="sm" onClick={() => setC({ pp: 90, pf: 10, fp: 0, ff: 0 })}>Judge always says pass</Button>
        </div>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Exact agreement" value={`${(po * 100).toFixed(0)}%`} sub="(both pass + both fail) ÷ n" />
          <Stat label="Agreement expected by chance" value={`${(pe * 100).toFixed(0)}%`} sub="from each rater's pass rate" />
        </div>
        <Stat label="Cohen's κ" value={kappa.toFixed(2)} sub={`(observed − chance) ÷ (1 − chance) · ${band}`} tone={kappa < 0.4 ? "danger" : "ok"} />
        <div className="text-[12px] text-muted">On skewed data, a judge can agree 85% of the time and still be barely better than chance. That&apos;s why the 2026 Berkeley study found exact match overstated κ by 34–41 points, and why this app reports κ (its 3B judge scored 0.09).</div>
      </div>
    </div>
  );
}

function PassKPanel() {
  const [p, setP] = useState(0.75);
  const ks = [1, 2, 3, 4, 5, 6, 8, 10];
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-3">
        <Slider label="Per-trial success rate p" value={p} set={setP} min={0.05} max={0.99} step={0.01} fmt={(x) => `${(x * 100).toFixed(0)}%`} />
        <div className="space-y-1 font-mono text-[12px] text-muted">
          <div>pass@k = 1 − (1 − p)^k · at least one of k trials succeeds</div>
          <div>pass^k = p^k · all k trials succeed</div>
        </div>
        <div className="text-[12px] text-muted">pass@k is right when a person picks the best of several attempts. pass^k is right for production consistency: a customer asking the same thing three times expects three right answers. Assumes independent trials.</div>
      </div>
      <table className="w-full text-[12.5px]">
        <thead><tr className="text-left text-muted"><th className="py-1 font-normal">k</th><th className="font-normal">pass@k</th><th className="font-normal">pass^k</th></tr></thead>
        <tbody>
          {ks.map((k) => {
            const at = 1 - (1 - p) ** k, all = p ** k;
            return (
              <tr key={k} className="border-t border-line">
                <td className="py-1.5 font-mono">{k}</td>
                <td><div className="flex items-center gap-2"><div className="h-2 rounded-full bg-ok" style={{ width: `${at * 70}px` }} /><span className="font-mono">{(at * 100).toFixed(0)}%</span></div></td>
                <td><div className="flex items-center gap-2"><div className="h-2 rounded-full bg-danger" style={{ width: `${all * 70}px` }} /><span className="font-mono">{(all * 100).toFixed(0)}%</span></div></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ reliability: retries and fallbacks

export function ReliabilityWidget() {
  const [p, setP] = useState(5);
  const [retries, setRetries] = useState(2);
  const [fallback, setFallback] = useState(true);
  const [q, setQ] = useState(2);
  const [lat, setLat] = useState(4);
  const [backoff, setBackoff] = useState(1);
  const [correlated, setCorrelated] = useState(false);
  const pf = p / 100, qf = q / 100;
  // Correlated failure (an outage): retries hit the same broken dependency, so they don't help.
  const primaryFail = correlated ? pf : pf ** (retries + 1);
  const success = 1 - primaryFail * (fallback ? qf : 1);
  const expAttempts = correlated ? 1 + (retries > 0 ? pf * retries : 0) : Array.from({ length: retries + 1 }, (_, i) => pf ** i).reduce((a, b) => a + b, 0);
  const backoffSum = Array.from({ length: retries }, (_, i) => backoff * 2 ** i).reduce((a, b) => a + b, 0);
  const worst = (retries + 1) * lat + backoffSum + (fallback ? lat : 0);
  const nines = (x: number) => (x >= 1 ? "∞" : (-Math.log10(1 - x)).toFixed(1));
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-3">
        <Slider label="Primary call failure rate (transient)" value={p} set={setP} min={0} max={50} step={1} fmt={(x) => `${x}%`} />
        <Slider label="Retries" value={retries} set={setRetries} min={0} max={5} step={1} fmt={String} />
        <div className="grid grid-cols-2 gap-3">
          <Num label="Call latency" value={lat} step={0.5} set={setLat} suffix="s" />
          <Num label="First backoff" value={backoff} step={0.5} set={setBackoff} suffix="s" />
        </div>
        <label className="flex items-center gap-2 text-[12.5px] text-ink"><input type="checkbox" checked={fallback} onChange={(e) => setFallback(e.target.checked)} className="accent-[var(--color-accent)]" />Fallback to a different model</label>
        {fallback && <Slider label="Fallback failure rate" value={q} set={setQ} min={0} max={50} step={1} fmt={(x) => `${x}%`} />}
        <label className="flex items-center gap-2 text-[12.5px] text-ink"><input type="checkbox" checked={correlated} onChange={(e) => setCorrelated(e.target.checked)} className="accent-[var(--color-accent)]" />Failures are correlated (the server is down)</label>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Request success rate" value={`${(success * 100).toFixed(success > 0.999 ? 3 : 1)}%`} sub={`${nines(success)} nines`} tone={success < 0.99 ? "danger" : "ok"} />
          <Stat label="Expected primary attempts" value={expAttempts.toFixed(2)} />
          <Stat label="Worst-case latency" value={`${worst.toFixed(1)} s`} sub="every attempt fails, then fallback" tone={worst > 30 ? "danger" : undefined} />
          <Stat label="Backoff waits (no jitter)" value={`${backoffSum.toFixed(1)} s`} sub="first × 2^i per retry" />
        </div>
        <div className="text-[12px] text-muted">Retries buy availability against <em>independent</em> failures and cost tail latency. Tick &quot;correlated&quot;: retries stop helping, and only a fallback to a <em>different</em> dependency (plus a circuit breaker so you stop hammering the broken one) keeps answers flowing. In production add full jitter so retries from many clients don&apos;t synchronise.</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ fine-tune vs RAG decision helper

const QUESTIONS = [
  { id: "fresh", q: "The knowledge changes often, or must be deleted on request" },
  { id: "cite", q: "Answers must cite their sources" },
  { id: "acl", q: "Different users may see different documents" },
  { id: "small", q: "The corpus is small and fixed (fits in a long context)" },
  { id: "format", q: "The model gets the format, tone or tool-call syntax wrong" },
  { id: "jargon", q: "Retrieval misses domain terms and jargon" },
  { id: "noise", q: "The model is distracted by irrelevant retrieved passages, or won't abstain" },
  { id: "verify", q: "The task is a checkable skill (SQL, math, code with tests)" },
  { id: "cost", q: "A big model works but is too slow or costly" },
] as const;
type QId = (typeof QUESTIONS)[number]["id"];

export function DecisionWidget() {
  const [a, setA] = useState<Partial<Record<QId, boolean>>>({ fresh: true, cite: true, acl: true });
  const recs: { t: string; why: string }[] = [];
  if (a.fresh || a.cite || a.acl) recs.push({ t: "RAG", why: "Freshness by re-indexing, citations, per-document permissions and deletable data are index operations, not weight updates." });
  if (a.small && !a.acl && !a.fresh) recs.push({ t: "Long context + prefix caching", why: "A small fixed corpus can live in the prompt; cache the prefix so it isn't re-read every time." });
  if (a.jargon) recs.push({ t: "Fine-tune the embedder (then the reranker)", why: "Cheapest, highest-return fine-tune in RAG: synthetic queries + filtered hard negatives, MNRL loss." });
  if (a.format) recs.push({ t: "Better prompt and constrained decoding, then SFT/LoRA", why: "Behaviour and format are what fine-tuning teaches well; try schemas and examples first." });
  if (a.noise) recs.push({ t: "RAFT-style LoRA on the generator", why: "Train with golden + distractor passages (and distractor-only examples for abstention) to teach use of context." });
  if (a.verify) recs.push({ t: "RLVR / GRPO with LoRA", why: "A checker gives the reward; rank-1 LoRA matches full fine-tuning for RL." });
  if (a.cost) recs.push({ t: "Distil into a smaller model or classifier", why: "SFT on the big model's outputs (then on-policy), or a small classifier for routing/guard decisions." });
  if (!recs.length) recs.push({ t: "Start with a prompt", why: "Nothing here needs new weights or an index yet. Write the prompt, build a small eval set, and revisit." });
  const warn = (a.fresh || a.acl) && (a.format || a.noise || a.verify);
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-1.5">
        {QUESTIONS.map((x) => (
          <label key={x.id} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-[12.5px]", a[x.id] ? "border-accent bg-accent-soft" : "border-line")}>
            <input type="checkbox" checked={!!a[x.id]} onChange={(e) => setA({ ...a, [x.id]: e.target.checked })} className="mt-0.5 accent-[var(--color-accent)]" />
            <span className="text-ink">{x.q}</span>
          </label>
        ))}
      </div>
      <div className="space-y-2">
        <div className="text-[12px] text-muted">Recommended, in order</div>
        {recs.map((r, i) => (
          <Card key={r.t} className="p-3">
            <div className="text-[13px] font-semibold text-ink">{i + 1}. {r.t}</div>
            <div className="mt-0.5 text-[12px] text-muted">{r.why}</div>
          </Card>
        ))}
        {warn && <div className="rounded-lg bg-warn-soft p-3 text-[12px] text-ink">Combine them: keep knowledge in retrieval and fine-tune only for behaviour. Never put private facts into the weights. They can be memorised and regurgitated, and can&apos;t be deleted on request.</div>}
        <div className="text-[11px] text-faint">Encodes the lesson&apos;s decision table (Ovadia et al.; Gekhman et al.; RAFT; LoRA Without Regret). A starting point for a conversation, not a substitute for an eval.</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ looped transformer depth

const HUGINN = [
  { r: 8, hs: 58.54, tps: 726 },
  { r: 16, hs: 64.67, tps: 380 },
  { r: 32, hs: 65.21, tps: 201 },
];

export function LoopDepthWidget() {
  const [blockLayers, setBlockLayers] = useState(4);
  const [loops, setLoops] = useState(8);
  const [blockParams, setBlockParams] = useState(1.5);
  const depth = blockLayers * loops;
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-3">
        <Slider label="Layers in the shared block" value={blockLayers} set={setBlockLayers} min={1} max={12} step={1} fmt={String} />
        <Slider label="Loops R" value={loops} set={setLoops} min={1} max={32} step={1} fmt={String} />
        <Num label="Parameters in the block" value={blockParams} step={0.1} set={setBlockParams} suffix="B" />
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Effective depth" value={`${depth} layers`} sub={`${blockLayers} × ${loops}`} />
          <Stat label="Parameters (memory)" value={`${blockParams.toFixed(1)}B`} sub="unchanged by looping" tone="ok" />
          <Stat label="Compute per token" value={`${loops}×`} sub="vs one pass of the block" tone={loops > 8 ? "danger" : undefined} />
          <Stat label="Untied model of same depth" value={`${(blockParams * loops).toFixed(1)}B`} sub="params it would need" />
        </div>
        <div className="text-[12px] text-muted">Looping buys depth (reasoning steps) without parameters, but every loop is extra sequential compute, and a naive KV cache grows R× too.</div>
      </div>
      <div className="space-y-3">
        <div className="text-[12px] text-muted">Huginn-3.5B, measured: more loops at test time</div>
        <table className="w-full text-[12.5px]">
          <thead><tr className="text-left text-muted"><th className="py-1 font-normal">Loops</th><th className="font-normal">HellaSwag</th><th className="font-normal">Tokens/s</th><th className="font-normal">1/R prediction</th></tr></thead>
          <tbody>
            {HUGINN.map((h) => (
              <tr key={h.r} className={cn("border-t border-line", h.r === loops && "bg-accent-soft")}>
                <td className="py-1.5 font-mono">{h.r}</td><td className="font-mono">{h.hs.toFixed(1)}%</td>
                <td className="font-mono">{h.tps}</td><td className="font-mono text-muted">{Math.round((726 * 8) / h.r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="text-[12px] text-muted">From 8 to 16 loops: +6.1 points for about half the throughput. From 16 to 32: +0.5 points for half again. Throughput tracks 1/R closely, so latency is the price. Set Loops to 8, 16 or 32 to highlight a row.</div>
        <div className="text-[11px] text-faint">Huginn numbers as reported in the looped-transformer survey (arXiv 2611.35712). The block-size calculator is illustrative.</div>
      </div>
    </div>
  );
}
