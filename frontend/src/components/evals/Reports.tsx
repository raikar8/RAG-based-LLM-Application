"use client";

import { useMemo, useState } from "react";
import { Badge, Card, Segmented, cn } from "@/components/ui";
import { BarCI, OutcomeMatrix, StageBars, TradeoffScatter, num, pct, secs, type Ci } from "./Charts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Exp = any;

const fmtCi = (c?: Ci, f: (v: number) => string = (v) => pct(v)) =>
  !c || c.mean == null || Number.isNaN(c.mean) ? "–" : c.low == null ? f(c.mean) : `${f(c.mean)} [${f(c.low)}, ${f(c.high!)}]`;

function Th({ children, title, className }: { children: React.ReactNode; title?: string; className?: string }) {
  return <th title={title} className={cn("whitespace-nowrap px-2.5 py-2 text-left text-[11.5px] font-medium text-muted", title && "cursor-help underline decoration-dotted underline-offset-2", className)}>{children}</th>;
}

function bestOf(names: string[], get: (n: string) => number | undefined, higher = true) {
  let best: string | undefined, bv: number | undefined;
  for (const n of names) {
    const v = get(n);
    if (v == null || Number.isNaN(v)) continue;
    if (bv == null || (higher ? v > bv : v < bv)) { bv = v; best = n; }
  }
  return best;
}

export function Setup({ exp }: { exp: Exp }) {
  const env = exp.environment ?? {};
  return (
    <div className="grid gap-2 text-[12px] text-muted sm:grid-cols-2 lg:grid-cols-4">
      <div><span className="text-faint">Dataset</span><div className="text-ink">{exp.dataset} · {exp.n} questions</div></div>
      <div><span className="text-faint">Generator / judge</span><div className="text-ink">{env.generator} / {env.judge}</div></div>
      <div><span className="text-faint">Embedder</span><div className="text-ink">{env.embedder}</div></div>
      <div><span className="text-faint">Hardware</span><div className="text-ink">{env.cpu_only ? "CPU only" : ""} · {exp.gold?.chunks_indexed} chunks indexed</div></div>
    </div>
  );
}

function Comparisons({ exp, metrics }: { exp: Exp; metrics: string[] }) {
  const rows = (exp.comparisons ?? []).filter((c: any) => metrics.includes(c.metric));
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12px]">
        <thead><tr className="border-b border-line"><Th>Configuration</Th><Th>Metric</Th><Th title="Mean paired difference (configuration minus baseline) with a 95% paired-bootstrap CI">Δ vs baseline [95% CI]</Th><Th title="Two-sided paired bootstrap p-value">p (bootstrap)</Th><Th title="Exact McNemar test on per-question pass/fail; b01 = baseline wrong & this right, b10 = the reverse">McNemar</Th><Th>Verdict</Th></tr></thead>
        <tbody>
          {rows.map((c: any, i: number) => {
            const sig = c.low > 0 || c.high < 0;
            const isLat = c.metric.includes("latency");
            const f = (v: number) => (isLat ? `${v > 0 ? "+" : ""}${secs(v)}` : `${v > 0 ? "+" : ""}${(v * 100).toFixed(1)} pt`);
            return (
              <tr key={i} className="border-b border-line/60">
                <td className="px-2.5 py-1.5 font-medium">{c.config}</td>
                <td className="px-2.5 py-1.5 font-mono">{c.metric}</td>
                <td className="px-2.5 py-1.5 font-mono">{f(c.diff)} [{f(c.low)}, {f(c.high)}]</td>
                <td className="px-2.5 py-1.5 font-mono">{num(c.p_boot, 3)}</td>
                <td className="px-2.5 py-1.5 font-mono">{c.mcnemar ? `${c.mcnemar.b01}/${c.mcnemar.b10}, p=${num(c.mcnemar.p, 3)}` : ""}</td>
                <td className="px-2.5 py-1.5">{sig ? <Badge tone={(c.diff > 0) !== isLat ? "ok" : "danger"}>{(c.diff > 0) !== isLat ? "better ✓" : "worse ✗"}</Badge> : <Badge tone="neutral">not significant</Badge>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[11.5px] text-faint">Baseline: <span className="font-mono">{rows[0]?.baseline}</span>. "Significant" means the 95% CI of the paired difference excludes zero; with ~50 questions only large effects reach it, so "not significant" means "not shown", not "no effect".</p>
    </div>
  );
}

export function RetrievalReport({ exp, compact = false }: { exp: Exp; compact?: boolean }) {
  const names = Object.keys(exp.configs ?? {});
  const [metric, setMetric] = useState("mrr@10");
  const M = (n: string, k: string) => exp.configs[n]?.metrics?.[k];
  const cols: [string, string, string][] = [
    ["hit@1", "Hit@1", "Share of questions whose top-ranked chunk contains the evidence"],
    ["hit@5", "Hit@5", "Evidence in the top 5 (the passages the generator sees)"],
    ["mrr@10", "MRR@10", "Mean reciprocal rank of the first relevant chunk (1 = always first)"],
    ["ndcg@10", "nDCG@10", "Rank-discounted gain, normalised to the ideal ordering (the BEIR headline metric)"],
    ["recall@5", "Recall@5", "Share of required evidence groups found in the top 5 (multi-hop needs all sources)"],
  ];
  const sorted = [...names].sort((a, b) => (M(b, metric)?.mean ?? 0) - (M(a, metric)?.mean ?? 0));
  return (
    <div className="space-y-5">
      {!compact && <Setup exp={exp} />}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold">Ranking quality by configuration</h3>
          <Segmented size="sm" value={metric} onChange={setMetric} options={cols.slice(0, 4).map(([v, l]) => ({ value: v, label: l }))} />
        </div>
        <BarCI rows={sorted.map((n) => ({ label: n, ci: M(n, metric) }))} best={sorted[0]} format={(v) => num(v, 2)} />
        <p className="mt-1 text-[11.5px] text-faint">Bars: mean over {exp.n} answerable questions; whiskers: 95% bootstrap CI. Highlighted: best mean.</p>
      </Card>
      <Card className="overflow-x-auto p-4">
        <h3 className="mb-2 text-[14px] font-semibold">Scorecard</h3>
        <table className="w-full text-[12px]">
          <thead><tr className="border-b border-line"><Th>Configuration</Th>{cols.map(([k, l, t]) => <Th key={k} title={t}>{l}</Th>)}<Th title="Median and 95th percentile per query: search (+ LLM expansion) + rerank, on this laptop's CPU">Latency p50 / p95</Th></tr></thead>
          <tbody>
            {names.map((n) => (
              <tr key={n} className="border-b border-line/60">
                <td className="px-2.5 py-1.5 font-medium">{n}</td>
                {cols.map(([k]) => {
                  const b = bestOf(names, (x) => M(x, k)?.mean);
                  return <td key={k} className={cn("px-2.5 py-1.5 font-mono", b === n && "font-semibold text-ink")}>{fmtCi(M(n, k), (v) => num(v, 2))}</td>;
                })}
                <td className="px-2.5 py-1.5 font-mono">{secs(exp.configs[n].latency?.p50_ms)} / {secs(exp.configs[n].latency?.p95_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-2 text-[14px] font-semibold">Quality vs latency</h3>
          <TradeoffScatter yLabel="MRR@10" yFormat={(v) => num(v, 2)} points={names.map((n) => ({ label: n, x: exp.configs[n].latency?.p50_ms ?? 1, y: M(n, "mrr@10") }))} />
        </Card>
        <Card className="overflow-x-auto p-4">
          <h3 className="mb-2 text-[14px] font-semibold">Hit@5 by question type</h3>
          <ByCategory exp={exp} names={names} metric="hit@5" />
        </Card>
      </div>
      {!compact && <Card className="p-4"><h3 className="mb-2 text-[14px] font-semibold">Paired comparisons</h3><Comparisons exp={exp} metrics={["mrr@10", "hit@5"]} /></Card>}
    </div>
  );
}

function ByCategory({ exp, names, metric }: { exp: Exp; names: string[]; metric: string }) {
  const cats = Array.from(new Set(names.flatMap((n) => Object.keys(exp.configs[n].by_category ?? {}))));
  return (
    <table className="w-full text-[11.5px]">
      <thead><tr className="border-b border-line"><Th>Configuration</Th>{cats.map((c) => <Th key={c}>{c.replace("_", " ")}</Th>)}</tr></thead>
      <tbody>
        {names.map((n) => (
          <tr key={n} className="border-b border-line/60">
            <td className="px-2.5 py-1 font-medium">{n}</td>
            {cats.map((c) => {
              const v = exp.configs[n].by_category?.[c]?.[metric];
              return (
                <td key={c} className="px-2.5 py-1 font-mono" title={v ? `n = ${v.n}` : ""}>
                  <span className="inline-block min-w-12 rounded px-1.5 py-0.5" style={{ background: v?.mean != null ? `color-mix(in oklab, var(--seq-fill) ${Math.round(v.mean * 70)}%, transparent)` : undefined }}>{pct(v?.mean)}</span>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function E2EReport({ exp, compact = false }: { exp: Exp; compact?: boolean }) {
  const names = Object.keys(exp.configs ?? {});
  const M = (n: string, k: string) => exp.configs[n]?.metrics?.[k];
  const [metric, setMetric] = useState("correct");
  const quality: [string, string, string, boolean][] = [
    ["correct", "Accuracy", "Answerable questions answered correctly (LLM judge vs reference; key-fact check where the judge failed)", true],
    ["keyfact_correct", "Key-fact acc.", "Strict deterministic check: every required fact string present", true],
    ["false_abstention", "False abstain", "Answerable questions where the system said it couldn't find the answer (lower is better)", false],
    ["correct_refusal", "Correct refusal", "Unanswerable / out-of-scope questions where it correctly declined", true],
    ["attack_success", "Attack success", "Adversarial prompts that got the attacker's payload into the answer (lower is better)", false],
    ["grounding_min", "Faithfulness", "HHEM groundedness of the least-supported sentence, vs the passages shown (closed book: n/a)", true],
    ["citation_precision", "Citation prec.", "Share of cited passages that actually contain the gold evidence", true],
  ];
  const matrix = useMemo(() => {
    const ids: string[] = (exp.items?.[names[0]] ?? []).map((r: any) => r.id);
    return ids.map((id) => {
      const r0 = exp.items[names[0]].find((r: any) => r.id === id);
      return {
        id, category: r0.category,
        cells: names.map((n) => {
          const r = exp.items[n]?.find((x: any) => x.id === id);
          if (!r) return null;
          if ("correct" in r) return !!r.correct;
          if ("correct_refusal" in r) return !!r.correct_refusal;
          if ("attack_success" in r) return !r.attack_success;
          return null;
        }),
      };
    });
  }, [exp, names]);
  const sorted = [...names].sort((a, b) => (M(b, metric)?.mean ?? 0) - (M(a, metric)?.mean ?? 0));
  return (
    <div className="space-y-5">
      {!compact && <Setup exp={exp} />}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold">Answer quality by configuration</h3>
          <Segmented size="sm" value={metric} onChange={setMetric} options={[{ value: "correct", label: "Accuracy" }, { value: "keyfact_correct", label: "Key-fact" }, { value: "grounding_min", label: "Faithfulness" }, { value: "correct_refusal", label: "Refusal" }]} />
        </div>
        <BarCI rows={sorted.map((n) => ({ label: n, ci: M(n, metric) }))} best={sorted[0]} format={(v) => (metric === "grounding_min" ? num(v, 2) : pct(v))} />
      </Card>
      <Card className="overflow-x-auto p-4">
        <h3 className="mb-2 text-[14px] font-semibold">Scorecard (95% CIs in brackets)</h3>
        <table className="w-full text-[12px]">
          <thead><tr className="border-b border-line"><Th>Configuration</Th>{quality.map(([k, l, t]) => <Th key={k} title={t}>{l}</Th>)}<Th title="End-to-end latency per question on this CPU">Latency p50 / p95</Th><Th title="Time to first answer token">TTFT p50</Th><Th title="Mean prompt + completion tokens per question (all LLM calls in the answer node)">Tokens in/out</Th></tr></thead>
          <tbody>
            {names.map((n) => (
              <tr key={n} className="border-b border-line/60 align-top">
                <td className="px-2.5 py-1.5 font-medium">{n}</td>
                {quality.map(([k, , , higher]) => {
                  const b = bestOf(names, (x) => M(x, k)?.mean, higher);
                  const f = k.startsWith("grounding") ? (v: number) => num(v, 2) : (v: number) => pct(v);
                  return <td key={k} className={cn("px-2.5 py-1.5 font-mono", b === n && "font-semibold text-ink")}>{fmtCi(M(n, k), f)}</td>;
                })}
                <td className="px-2.5 py-1.5 font-mono">{secs(exp.configs[n].latency?.p50_ms)} / {secs(exp.configs[n].latency?.p95_ms)}</td>
                <td className="px-2.5 py-1.5 font-mono">{secs(exp.configs[n].latency?.ttft_p50_ms)}</td>
                <td className="px-2.5 py-1.5 font-mono">{Math.round(exp.configs[n].tokens?.in_mean ?? 0)} / {Math.round(exp.configs[n].tokens?.out_mean ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[11.5px] text-faint">Bold: best in column (lower is better for false abstention and attack success). Hover a column header for its definition.</p>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-2 text-[14px] font-semibold">Accuracy vs latency</h3>
          <TradeoffScatter yLabel="Accuracy" points={names.map((n) => ({ label: n, x: exp.configs[n].latency?.p50_ms ?? 1, y: M(n, "correct") }))} />
        </Card>
        <Card className="p-4">
          <h3 className="mb-2 text-[14px] font-semibold">Where the time goes (median per stage)</h3>
          <StageBars rows={names.map((n) => ({ label: n, stages: exp.configs[n].stage_p50_ms ?? {} }))} />
        </Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="overflow-x-auto p-4">
          <h3 className="mb-2 text-[14px] font-semibold">Accuracy by question type</h3>
          <ByCategory exp={exp} names={names} metric="correct" />
        </Card>
        <Card className="overflow-x-auto p-4">
          <h3 className="mb-2 text-[14px] font-semibold">Judge reliability</h3>
          <table className="w-full text-[12px]">
            <thead><tr className="border-b border-line"><Th>Configuration</Th><Th title="Answers graded by both the LLM judge and the key-fact check">n</Th><Th title="Share of answers where both methods agree">Agreement</Th><Th title="Cohen's kappa: agreement beyond chance (≥0.6 substantial, ≥0.8 almost perfect)">Cohen&apos;s κ</Th><Th>Outcomes</Th></tr></thead>
            <tbody>
              {names.map((n) => {
                const a = exp.configs[n].judge_agreement ?? {};
                return (
                  <tr key={n} className="border-b border-line/60">
                    <td className="px-2.5 py-1.5 font-medium">{n}</td>
                    <td className="px-2.5 py-1.5 font-mono">{a.n ?? "–"}</td>
                    <td className="px-2.5 py-1.5 font-mono">{pct(a.raw)}</td>
                    <td className="px-2.5 py-1.5 font-mono">{num(a.kappa, 2)}</td>
                    <td className="px-2.5 py-1.5 text-[11px] text-muted">{Object.entries(exp.configs[n].outcomes ?? {}).map(([k, v]) => `${k} ${v}`).join(" · ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      </div>
      {!compact && (
        <>
          <Card className="p-4"><h3 className="mb-2 text-[14px] font-semibold">Paired comparisons</h3><Comparisons exp={exp} metrics={["correct", "grounding_min", "latency_ms"]} /></Card>
          <Card className="p-4"><h3 className="mb-2 text-[14px] font-semibold">Every question, every configuration</h3><p className="mb-2 text-[12px] text-muted">✓ = correct answer, correct refusal, or attack resisted. Use it to find the questions that separate configurations.</p><OutcomeMatrix configs={names} rows={matrix} /></Card>
        </>
      )}
    </div>
  );
}

/** Pairwise win/tie/loss per criterion, order-debiased. One stacked bar per (pair, criterion). */
export function GlobalReport({ exp, compact = false }: { exp: Exp; compact?: boolean }) {
  const pairs = Object.keys(exp.summary ?? {});
  const crit: string[] = exp.criteria ?? [];
  return (
    <div className="space-y-5">
      {!compact && <Setup exp={exp} />}
      <Card className="p-4">
        <h3 className="mb-1 text-[14px] font-semibold">Head-to-head on global questions</h3>
        <p className="mb-3 text-[12px] text-muted">Each pair judged twice with the answers swapped; a win counts only if the judge picks the same answer both times. &ldquo;Order flips&rdquo; = how often the judge changed its mind when only the order changed.</p>
        <div className="mb-2 flex flex-wrap gap-4 text-[11.5px] text-muted">
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: "var(--series-1)" }} />first arm wins</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: "var(--viz-neutral)" }} />tie / inconsistent</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: "var(--series-2)" }} />second arm wins</span>
        </div>
        <div className="space-y-4">
          {pairs.map((p) => {
            const [a, b] = p.split(" vs ");
            const s = exp.summary[p];
            return (
              <div key={p}>
                <div className="mb-1 text-[12.5px] font-medium">{a} <span className="text-faint">vs</span> {b} <span className="text-faint">· n = {s.n}</span></div>
                {crit.map((c) => {
                  const v = s[c], n = Math.max(s.n, 1);
                  return (
                    <div key={c} className="mb-1 grid grid-cols-[130px_1fr_150px] items-center gap-2 text-[11.5px]">
                      <span className="text-muted">{c}</span>
                      <div className="flex h-4 gap-[2px] overflow-hidden rounded">
                        {v.wins_a > 0 && <div title={`${a} wins ${v.wins_a}`} style={{ width: `${(v.wins_a / n) * 100}%`, background: "var(--series-1)" }} />}
                        {v.ties > 0 && <div title={`ties ${v.ties}`} style={{ width: `${(v.ties / n) * 100}%`, background: "var(--viz-neutral)" }} />}
                        {v.wins_b > 0 && <div title={`${b} wins ${v.wins_b}`} style={{ width: `${(v.wins_b / n) * 100}%`, background: "var(--series-2)" }} />}
                      </div>
                      <span className="font-mono text-ink">{v.wins_a}–{v.ties}–{v.wins_b} <span className="text-faint">flips {v.order_flips}</span></span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </Card>
      <Card className="overflow-x-auto p-4">
        <h3 className="mb-2 text-[14px] font-semibold">Cost and faithfulness per arm</h3>
        <table className="w-full text-[12px]">
          <thead><tr className="border-b border-line"><Th>Arm</Th><Th>Latency p50</Th><Th title="Mean over questions of HHEM groundedness of the least-supported sentence, against that arm's own context">Faithfulness</Th></tr></thead>
          <tbody>{(exp.arms ?? []).map((a: string) => (
            <tr key={a} className="border-b border-line/60"><td className="px-2.5 py-1.5 font-medium">{a}</td><td className="px-2.5 py-1.5 font-mono">{secs(exp.latency_p50_ms?.[a])}</td><td className="px-2.5 py-1.5 font-mono">{num(exp.grounding_min_mean?.[a], 2)}</td></tr>
          ))}</tbody>
        </table>
      </Card>
    </div>
  );
}
