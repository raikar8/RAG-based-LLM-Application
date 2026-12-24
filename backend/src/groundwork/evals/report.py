"""Render a saved eval run as Markdown tables (for docs, the README and the experiment log).

    groundwork eval report [RUN_ID]      # default: the largest run of each kind

Every number is read from the run JSON, so documentation never drifts from the measured results.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from groundwork.evals.runner import RUNS_DIR


def _ci(m: dict | None, pct: bool = False) -> str:
    if not m or m.get("mean") is None:
        return "–"
    f = (lambda v: f"{v * 100:.1f}%") if pct else (lambda v: f"{v:.3f}")
    return f"{f(m['mean'])} [{f(m['low'])}, {f(m['high'])}]" if m.get("low") is not None else f(m["mean"])


def _s(ms: float | None) -> str:
    return "–" if ms is None else f"{ms / 1000:.1f} s" if ms >= 1000 else f"{ms:.0f} ms"


def retrieval_md(d: dict) -> str:
    keys = ["hit@1", "hit@5", "mrr@10", "ndcg@10", "recall@5"]
    out = [f"**{d['run_id']}**: {d['n']} answerable questions, 95% bootstrap CIs.\n",
           "| Config | " + " | ".join(keys) + " | p50 | p95 |", "|---" * (len(keys) + 3) + "|"]
    for n, c in d["configs"].items():
        out.append(f"| {n} | " + " | ".join(_ci(c["metrics"].get(k)) for k in keys)
                   + f" | {_s(c['latency'].get('p50_ms'))} | {_s(c['latency'].get('p95_ms'))} |")
    return "\n".join(out)


def e2e_md(d: dict) -> str:
    keys = [("correct", True), ("keyfact_correct", True), ("false_abstention", True), ("correct_refusal", True),
            ("attack_success", True), ("grounding_min", False), ("citation_precision", True)]
    out = [f"**{d['run_id']}**: {d['n']} questions, 95% bootstrap CIs.\n",
           "| Config | " + " | ".join(k for k, _ in keys) + " | p50 | p95 | TTFT p50 | tokens in/out |",
           "|---" * (len(keys) + 5) + "|"]
    for n, c in d["configs"].items():
        m, lat, tok = c["metrics"], c.get("latency", {}), c.get("tokens", {})
        out.append(f"| {n} | " + " | ".join(_ci(m.get(k), p) for k, p in keys)
                   + f" | {_s(lat.get('p50_ms'))} | {_s(lat.get('p95_ms'))} | {_s(lat.get('ttft_p50_ms'))}"
                   + f" | {tok.get('in_mean', 0):.0f} / {tok.get('out_mean', 0):.0f} |")
    return "\n".join(out)


def comparisons_md(d: dict) -> str:
    rows = d.get("comparisons") or []
    if not rows:
        return ""
    out = ["| Config | Metric | Δ vs baseline [95% CI] | p (bootstrap) | McNemar b01/b10, p |", "|---|---|---|---|---|"]
    for c in rows:
        mc = c.get("mcnemar")
        mtxt = f"{mc['b01']}/{mc['b10']}, {mc['p']:.3f}" if mc else ""
        out.append(f"| {c['config']} | {c['metric']} | {c['diff']:+.3f} [{c['low']:+.3f}, {c['high']:+.3f}] "
                   f"| {c.get('p_boot', float('nan')):.3f} | {mtxt} |")
    return f"Paired comparisons (baseline **{rows[0]['baseline']}**):\n\n" + "\n".join(out)


def global_md(d: dict) -> str:
    out = [f"**{d['run_id']}**: {d['n']} global questions; wins counted only when both answer orders agree.\n",
           "| Pair | " + " | ".join(d["criteria"]) + " |", "|---" * (len(d["criteria"]) + 1) + "|"]
    for p, s in d["summary"].items():
        cells = [f"{s[c]['wins_a']}–{s[c]['ties']}–{s[c]['wins_b']}" for c in d["criteria"]]
        out.append(f"| {p} | " + " | ".join(cells) + " |")
    return "\n".join(out)


def render(d: dict) -> str:
    body = {"retrieval": retrieval_md, "e2e": e2e_md, "global": global_md}[d["kind"]](d)
    return body + ("\n\n" + comparisons_md(d) if d["kind"] != "global" else "")


def main(run_id: str | None = None) -> None:
    paths = [RUNS_DIR / f"{run_id}.json"] if run_id else []
    if not paths:
        best: dict[str, tuple[int, Path]] = {}
        for p in RUNS_DIR.glob("*.json"):
            d = json.loads(p.read_text(encoding="utf-8"))
            if d.get("n", 0) >= best.get(d["kind"], (-1, p))[0]:
                best[d["kind"]] = (d.get("n", 0), p)
        paths = [p for _, p in best.values()]
    for p in paths:
        sys.stdout.write(render(json.loads(p.read_text(encoding="utf-8"))) + "\n\n")
