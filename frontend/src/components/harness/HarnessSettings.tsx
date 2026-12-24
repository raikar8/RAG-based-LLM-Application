"use client";

import type { HarnessConfig } from "@/lib/api";
import { PRESETS } from "@/lib/harness";
import { cn, Segmented, Toggle } from "@/components/ui";

export type Overrides = Partial<HarnessConfig>;

export function HarnessSettings({ preset, setPreset, overrides, setOverrides, compact }: {
  preset: string; setPreset: (p: string) => void; overrides: Overrides; setOverrides: (o: Overrides) => void; compact?: boolean;
}) {
  const set = <K extends keyof HarnessConfig>(k: K, v: HarnessConfig[K]) => setOverrides({ ...overrides, [k]: v });
  const val = <K extends keyof HarnessConfig>(k: K, dflt: HarnessConfig[K]) => (overrides[k] ?? dflt) as HarnessConfig[K];
  const naive = preset === "naive";

  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Preset</div>
        <div className="grid grid-cols-2 gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.value} onClick={() => { setPreset(p.value); setOverrides({}); }} title={p.hint}
              className={cn("cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-colors",
                preset === p.value ? "border-accent bg-accent-soft/50" : "border-line hover:bg-surface-2")}>
              <div className="text-[12.5px] font-medium">{p.label}</div>
              {!compact && <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted">{p.hint}</div>}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Retrieval (tools)</div>
        <Segmented size="sm" value={val("retrieval_mode", naive ? "dense" : "hybrid")} onChange={(v) => set("retrieval_mode", v)}
          options={[{ value: "hybrid", label: "Hybrid" }, { value: "dense", label: "Dense" }, { value: "sparse", label: "BM25" }]} />
        <Toggle label="Cross-encoder rerank" hint="Re-order candidates by reading query + passage together"
          checked={val("rerank", !naive && preset !== "naive")} onChange={(v) => set("rerank", v)} />
        <label className="block py-1.5 text-[13px] font-medium">
          Passages for the model: <span className="font-mono">{val("top_k", 5)}</span>
          <input type="range" min={1} max={10} value={val("top_k", 5)} onChange={(e) => set("top_k", +e.target.value)} className="mt-1 w-full accent-[var(--accent)]" />
        </label>
      </div>
      <div>
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Guides & sensors</div>
        <Toggle label="Input guardrails" hint="Injection classifier + Llama Guard" checked={val("input_guards", !["naive", "retrieval"].includes(preset))} onChange={(v) => set("input_guards", v)} />
        <Toggle label="Citation check" hint="Deterministic: cited ids must exist" checked={val("citation_check", !["naive", "retrieval"].includes(preset))} onChange={(v) => set("citation_check", v)} />
        <Toggle label="Grounding check" hint="HHEM scores each sentence vs its evidence" checked={val("grounding_check", !["naive", "retrieval"].includes(preset))} onChange={(v) => set("grounding_check", v)} />
        <Toggle label="Output guardrails" hint="Safety + PII masking on the answer" checked={val("output_guards", preset === "full")} onChange={(v) => set("output_guards", v)} />
        <div className="py-1.5">
          <div className="text-[13px] font-medium">Query rewrite</div>
          <div className="mb-1 text-[11.5px] text-muted">On fail = only when retrieval finds nothing relevant (research: always-on rewriting can hurt)</div>
          <Segmented size="sm" value={val("query_rewrite", ["full"].includes(preset) ? "on_fail" : "off")} onChange={(v) => set("query_rewrite", v)}
            options={[{ value: "off", label: "Off" }, { value: "on_fail", label: "On fail" }, { value: "always", label: "Always" }]} />
        </div>
      </div>
    </div>
  );
}
