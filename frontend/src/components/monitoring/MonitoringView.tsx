"use client";

/**
 * Live monitoring for the running system: health of every dependency, what users asked and how the
 * harness answered, where the time went, which guards fired, and whether recent questions have
 * drifted away from the reference period. Reads /api/health and /api/monitoring/summary (both
 * computed from the query log). Prometheus/Grafana/Langfuse hold the same signals as time series.
 */

import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, ExternalLink, RefreshCw, XCircle } from "lucide-react";
import { api, errMsg, Json } from "@/lib/api";
import { Badge, Button, Card, EmptyState, Segmented, Spinner, Stat, cn, fmtMs } from "@/components/ui";
import { StageBars, num, pct } from "@/components/evals/Charts";

type Health = Awaited<ReturnType<typeof api.health>>;
type Window = "24" | "168" | "720";

// What each outcome means, and whether it is good, expected or a problem.
const OUTCOMES: Record<string, { label: string; tone: "ok" | "warn" | "danger" | "neutral"; explain: string }> = {
  answered: { label: "Answered", tone: "ok", explain: "Answer passed the grounding check against its cited passages." },
  answered_flagged: { label: "Answered, flagged", tone: "warn", explain: "Answered, but some sentences scored below the grounding threshold." },
  unverified: { label: "Unverified", tone: "warn", explain: "Answered with verification switched off for this request." },
  closed_book: { label: "Closed book", tone: "neutral", explain: "Answered without retrieval (chit-chat or an explicit no-retrieval preset)." },
  abstained: { label: "Abstained", tone: "neutral", explain: "No passage was relevant enough, so the system said it could not find the answer." },
  unsupported: { label: "Unsupported", tone: "danger", explain: "Regeneration still failed the grounding check; the answer was withheld." },
  blocked: { label: "Blocked", tone: "danger", explain: "An input or output guard (injection, safety, PII) stopped the request." },
  error: { label: "Error", tone: "danger", explain: "A dependency failed (model server, vector store, database)." },
  cancelled: { label: "Cancelled", tone: "neutral", explain: "The user left or pressed Stop before the answer finished." },
};
const TONE_BAR: Record<string, string> = { ok: "var(--series-1)", warn: "var(--series-3)", danger: "var(--series-8)", neutral: "var(--series-4)" };

const TOOLS = [
  { name: "Grafana", url: "http://localhost:3001", what: "24-panel dashboard over the Prometheus metrics", profile: "observability" },
  { name: "Prometheus", url: "http://localhost:9090/alerts", what: "Raw metrics and the 6 alert rules", profile: "observability" },
  { name: "Langfuse", url: "http://localhost:3100", what: "Per-request traces: every node, prompt and output", profile: "tracing" },
];

export function MonitoringView() {
  const [hours, setHours] = useState<Window>("168");
  const [health, setHealth] = useState<Health | null>(null);
  const [sum, setSum] = useState<Json>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (h: Window) => {
    setBusy(true);
    try {
      const [hh, s] = await Promise.all([api.health().catch(() => null), api.monitoring(undefined, Number(h))]);
      setHealth(hh); setSum(s); setErr("");
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all([api.health().catch(() => null), api.monitoring(undefined, Number(hours))])
      .then(([hh, s]) => { if (alive) { setHealth(hh); setSum(s); setErr(""); } })
      .catch((e) => { if (alive) setErr(errMsg(e)); });
    return () => { alive = false; };
  }, [hours]);

  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <div className="mb-1 text-[13px] font-semibold text-accent">Monitoring</div>
          <h1 className="text-2xl font-semibold tracking-tight">How the live system is behaving</h1>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">
            Evals tell you how good a version was before release; monitoring tells you how it behaves with real questions.
            Every answer writes one row to the query log (PII masked), and these panels are computed from it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Segmented size="sm" value={hours} onChange={setHours} options={[
            { value: "24", label: "24 h" }, { value: "168", label: "7 days" }, { value: "720", label: "30 days" }]} />
          <Button size="sm" loading={busy} onClick={() => load(hours)} icon={<RefreshCw className="size-3.5" />}>Refresh</Button>
        </div>
      </div>

      <HealthRow health={health} />

      {err ? (
        <Card className="mt-6 p-5 text-[13px] text-danger">Could not load the monitoring summary: {err}</Card>
      ) : !sum ? (
        <div className="grid h-60 place-items-center"><Spinner className="size-5" /></div>
      ) : sum.questions === 0 ? (
        <div className="mt-6">
          <EmptyState icon={<Activity className="size-5" />} title="No questions in this window yet">
            Ask something in a notebook and come back: each answer adds a row to the query log.
          </EmptyState>
          <DriftCard drift={sum.drift} />
          <ToolsCard />
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Stat label="Questions" value={sum.questions} sub={`last ${hours === "24" ? "24 hours" : hours === "168" ? "7 days" : "30 days"}`} />
            <Stat label="Abstention rate" value={pct(sum.abstain_rate)} tone={sum.abstain_rate > 0.4 ? "warn" : undefined} sub="alert fires above 40%" />
            <Stat label="Latency p50" value={fmtMs(sum.latency_ms.p50)} sub={`p95 ${fmtMs(sum.latency_ms.p95)}`} tone={sum.latency_ms.p95 > 120000 ? "warn" : undefined} />
            <Stat label="Time to first token" value={fmtMs(sum.ttft_ms.p50)} sub={`p95 ${fmtMs(sum.ttft_ms.p95)}`} />
            <Stat label="Mean grounding" value={num(sum.grounding.mean)} sub={`${sum.grounding.below_threshold} answer(s) below threshold`} tone={sum.grounding.below_threshold ? "warn" : "ok"} />
            <Stat label="Feedback" value={<span className="whitespace-nowrap">↑ {sum.feedback.up} <span className="text-muted">/</span> ↓ {sum.feedback.down}</span>} sub="thumbs up / down on answers" />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="p-5">
              <h3 className="text-[14px] font-semibold">Outcomes</h3>
              <p className="mb-3 text-[12.5px] text-muted">What the harness did with each question. A rising abstention or blocked share is the first sign that retrieval or a guard has gone wrong.</p>
              <OutcomeBars outcomes={sum.outcomes} total={sum.questions} />
            </Card>
            <Card className="p-5">
              <h3 className="text-[14px] font-semibold">Where the time goes</h3>
              <p className="mb-3 text-[12.5px] text-muted">Median milliseconds per harness stage. On a CPU the generator dominates; on a GPU, reranking and guards become the visible part.</p>
              <StageBars rows={[{ label: "Median per stage", stages: sum.stage_ms_p50 }]} />
              <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-[12px]">
                {Object.entries(sum.stage_ms_p50 as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                  <div key={k} className="flex justify-between border-b border-line/60 py-0.5"><span className="font-mono text-muted">{k}</span><span className="font-mono tabular-nums">{fmtMs(v)}</span></div>
                ))}
              </div>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="p-5">
              <h3 className="text-[14px] font-semibold">Retrieval confidence</h3>
              <p className="mb-3 text-[12.5px] text-muted">Score of the best passage after reranking. Many low scores mean users ask about things the sources don&apos;t cover, or retrieval is failing.</p>
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Top rerank score, median" value={num(sum.top_rerank_score.p50)} />
                <Stat label="Share with top score < 0.1" value={pct(sum.top_rerank_score.low_share)} tone={sum.top_rerank_score.low_share > 0.3 ? "warn" : undefined} />
              </div>
            </Card>
            <Card className="p-5">
              <h3 className="text-[14px] font-semibold">Guardrail triggers</h3>
              <p className="mb-3 text-[12.5px] text-muted">Which guard fired, and at which stage. Triggers on ordinary questions are over-refusals worth reviewing.</p>
              {Object.keys(sum.guard_flags).length === 0 ? (
                <p className="text-[13px] text-muted">No guard fired in this window.</p>
              ) : (
                <table className="w-full text-[12.5px]">
                  <thead><tr className="text-left text-muted"><th className="py-1 font-medium">Guard</th><th className="font-medium">Stage</th><th className="text-right font-medium">Count</th></tr></thead>
                  <tbody>
                    {Object.entries(sum.guard_flags as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([k, v]) => {
                      const [g, st] = k.split(":");
                      return <tr key={k} className="border-t border-line"><td className="py-1 font-mono">{g}</td><td className="text-muted">{st}</td><td className="text-right font-mono tabular-nums">{v}</td></tr>;
                    })}
                  </tbody>
                </table>
              )}
            </Card>
          </div>

          <DriftCard drift={sum.drift} />

          <Card className="overflow-x-auto p-5">
            <h3 className="mb-3 text-[14px] font-semibold">Recent questions</h3>
            <table className="w-full min-w-[720px] text-[12.5px]">
              <thead><tr className="text-left text-muted">
                <th className="py-1.5 font-medium">When</th><th className="font-medium">Question (PII masked)</th><th className="font-medium">Outcome</th>
                <th className="text-right font-medium">Latency</th><th className="text-right font-medium">Grounding</th><th className="text-right font-medium">Top rerank</th>
              </tr></thead>
              <tbody>
                {(sum.recent as Json[]).map((r, i) => {
                  const o = OUTCOMES[r.outcome] ?? { label: r.outcome, tone: "neutral" as const };
                  return (
                    <tr key={i} className="border-t border-line align-top">
                      <td className="whitespace-nowrap py-1.5 pr-3 text-muted">{new Date(r.at).toLocaleString()}</td>
                      <td className="max-w-[420px] pr-3">{r.question}</td>
                      <td className="pr-3"><Badge tone={o.tone}>{o.label}</Badge></td>
                      <td className="text-right font-mono tabular-nums">{fmtMs(r.latency_ms)}</td>
                      <td className="text-right font-mono tabular-nums">{num(r.grounding)}</td>
                      <td className="text-right font-mono tabular-nums">{num(r.top_rerank)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>

          <ToolsCard />
        </div>
      )}
    </div>
  );
}

function HealthRow({ health }: { health: Health | null }) {
  if (!health) return <Card className="flex items-center gap-2 p-4 text-[13px] text-danger"><XCircle className="size-4" /> Backend unreachable.</Card>;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {health.checks.map((c) => (
        <Card key={c.name} className="flex items-start gap-2.5 p-3.5">
          {c.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />}
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium capitalize">{c.name.replace("_", " ")}</div>
            <div className="truncate font-mono text-[11.5px] text-muted" title={c.detail}>{c.detail}</div>
            <div className="text-[11px] text-faint">{c.ok ? `${Math.round(c.ms)} ms` : "down"}</div>
          </div>
        </Card>
      ))}
    </div>
  );
}

function OutcomeBars({ outcomes, total }: { outcomes: Record<string, number>; total: number }) {
  const rows = Object.entries(outcomes).sort((a, b) => b[1] - a[1]);
  return (
    <div className="space-y-2">
      {rows.map(([k, v]) => {
        const o = OUTCOMES[k] ?? { label: k, tone: "neutral" as const, explain: "" };
        return (
          <div key={k} title={o.explain} className="grid grid-cols-[140px_1fr_80px] items-center gap-3 text-[12.5px]">
            <span>{o.label}</span>
            <div className="h-3.5 rounded bg-surface-2">
              <div className="h-full rounded" style={{ width: `${Math.max((v / total) * 100, 1)}%`, background: TONE_BAR[o.tone] }} />
            </div>
            <span className="text-right font-mono tabular-nums">{v} <span className="text-muted">({pct(v / total)})</span></span>
          </div>
        );
      })}
    </div>
  );
}

function DriftCard({ drift }: { drift: Json }) {
  return (
    <Card className="mt-6 p-5 first:mt-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h3 className="text-[14px] font-semibold">Query drift</h3>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Evidently compares recent questions (last 7 days) with a reference period (the 30 days before) on 9 signals:
            question length, retrieval scores, grounding, latency, outcome and route. Drift means the questions or the
            system&apos;s behaviour changed, so eval results from the old distribution may no longer hold.
          </p>
        </div>
        {drift?.status === "ok" && (
          <Badge tone={drift.share_drifted > 0.5 ? "danger" : drift.drifted_count ? "warn" : "ok"}>
            {drift.drifted_count} of {Object.keys(drift.columns).length} signals drifted
          </Badge>
        )}
      </div>
      {!drift ? (
        <p className="mt-3 text-[13px] text-muted">No drift report yet. Run <code className="font-mono">groundwork drift</code> (in Docker: <code className="font-mono">docker compose run --rm api drift</code>); schedule it daily in production.</p>
      ) : drift.status !== "ok" ? (
        <p className="mt-3 flex items-center gap-2 text-[13px] text-muted"><AlertTriangle className="size-4 text-warn" />
          Not enough data yet: {drift.n_current} recent and {drift.n_reference} reference questions (needs {drift.min_rows} in each window).</p>
      ) : (
        <table className="mt-3 w-full text-[12.5px]">
          <thead><tr className="text-left text-muted"><th className="py-1 font-medium">Signal</th><th className="font-medium">Test</th><th className="text-right font-medium">p-value</th><th className="text-right font-medium">Status</th></tr></thead>
          <tbody>
            {Object.entries(drift.columns as Record<string, { method: string; p_value: number; drifted: boolean }>).map(([c, v]) => (
              <tr key={c} className="border-t border-line">
                <td className="py-1 font-mono">{c}</td><td className="text-muted">{v.method}</td>
                <td className="text-right font-mono tabular-nums">{v.p_value < 0.001 ? "<0.001" : v.p_value.toFixed(3)}</td>
                <td className={cn("text-right", v.drifted ? "text-danger" : "text-ok")}>{v.drifted ? "drifted" : "stable"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {drift?.created_at && <p className="mt-2 text-[11.5px] text-faint">Report from {new Date(drift.created_at).toLocaleString()}.</p>}
    </Card>
  );
}

function ToolsCard() {
  return (
    <Card className="mt-6 p-5">
      <h3 className="text-[14px] font-semibold">Production observability tools</h3>
      <p className="mb-3 text-[12.5px] text-muted">The same signals as time series, with alerting. Started with Docker Compose profiles; the links work once that profile is up.</p>
      <div className="grid gap-3 md:grid-cols-3">
        {TOOLS.map((t) => (
          <a key={t.name} href={t.url} target="_blank" rel="noreferrer" className="group rounded-lg border border-line p-3.5 transition hover:border-accent/50 hover:bg-surface-2">
            <div className="flex items-center gap-1.5 text-[13px] font-medium">{t.name} <ExternalLink className="size-3 text-muted group-hover:text-accent" /></div>
            <div className="mt-0.5 text-[12px] text-muted">{t.what}</div>
            <code className="mt-1.5 block font-mono text-[11px] text-faint">--profile {t.profile}</code>
          </a>
        ))}
      </div>
    </Card>
  );
}
