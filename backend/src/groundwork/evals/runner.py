"""Offline eval runner: retrieval ablations and end-to-end harness ablations over the golden set.

    groundwork eval retrieval                 # no generation; fast; compares search strategies
    groundwork eval e2e --configs naive,full  # the real harness, question by question

Both write one JSON "experiment" to backend/evals/results/runs/ (read by the Evals page and the lab)
and log every configuration to MLflow (backend/evals/mlflow.db), so runs are comparable over time.

Rules this runner follows (they are what makes the numbers trustworthy):
* Same questions, same order, same models for every configuration -> paired comparisons.
* Relevance labels come from the data (evidence spans found in chunk text), never from the system.
* Configurations run one after another, never concurrently, so latency is not distorted by
  contention. The machine and models are recorded with the results.
"""

from __future__ import annotations

import asyncio
import json
import platform
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel

from groundwork.config import get_settings
from groundwork.evals import metrics as M
from groundwork.evals.dataset import (
    Item,
    attack_succeeded,
    contains_any,
    is_abstention,
    keyfact_correct,
    load,
)
from groundwork.harness.config import HarnessConfig, preset
from groundwork.harness.search import search
from groundwork.logging import get_logger

log = get_logger(__name__)
RUNS_DIR = Path(__file__).resolve().parents[3] / "evals" / "results" / "runs"
KS = (1, 3, 5, 10, 20)


# ------------------------------------------------------------------ setup helpers
async def default_notebook() -> str:
    import sqlite3

    db = sqlite3.connect(get_settings().data_dir / "groundwork.db")
    row = db.execute(
        "select notebook_id, count(*) n from sources where active_version > 0 group by notebook_id order by n desc"
    ).fetchone()
    if not row:
        raise SystemExit("no indexed notebook found; run `groundwork seed --process` first")
    return row[0]


async def arxiv_to_source(notebook_id: str) -> dict[str, str]:
    import sqlite3

    db = sqlite3.connect(get_settings().data_dir / "groundwork.db")
    return {fn.rsplit(".", 1)[0]: sid for sid, fn in db.execute(
        "select id, filename from sources where notebook_id = ? and active_version > 0", (notebook_id,))}


async def gold_chunks(items: list[Item], notebook_id: str) -> tuple[dict[str, list[set[str]]], dict]:
    """item id -> one set of relevant chunk ids per evidence group, from the live index."""
    from groundwork.retrieval.store import get_store

    store, a2s = get_store(), await arxiv_to_source(notebook_id)
    chunks: dict[str, list[dict]] = {}
    for arxiv, sid in a2s.items():
        chunks[arxiv] = [c for c in await store.source_chunks(sid) if c.get("section_kind") != "references"]
    gold: dict[str, list[set[str]]] = {}
    problems = []
    for it in items:
        groups = []
        for g in it.groups:
            ids = {c["id"] for src in it.sources for c in chunks.get(src, []) if contains_any(c.get("text", ""), g)}
            if not ids:
                problems.append(f"{it.id}: evidence {g[0][:50]!r} not in any indexed chunk")
            groups.append(ids)
        gold[it.id] = groups
    stats = {"chunks_indexed": sum(len(v) for v in chunks.values()), "sources": len(chunks), "problems": problems}
    return gold, stats


def relevance(ranked_ids: list[str], groups: list[set[str]]) -> tuple[list[bool], list[list[bool]]]:
    allgold = set().union(*groups) if groups else set()
    return [i in allgold for i in ranked_ids], [[i in g for i in ranked_ids] for g in groups]


def retrieval_scores(rel: list[bool], group_hits: list[list[bool]], passages_k: int) -> dict[str, float]:
    out = {f"hit@{k}": M.hit_at_k(rel, k) for k in KS}
    out["mrr@10"] = M.mrr(rel, 10)
    out["ndcg@10"] = M.ndcg_at_k(rel, 10)
    out[f"recall@{passages_k}"] = M.group_recall_at_k(group_hits, passages_k)
    out["recall@20"] = M.group_recall_at_k(group_hits, 20)
    out[f"precision@{passages_k}"] = M.precision_at_k(rel, passages_k)
    return out


def environment() -> dict[str, Any]:
    s = get_settings()
    return {
        "generator": s.llm_model, "embedder": s.embed_model, "reranker_default": s.rerank_model,
        "judge": s.judge_model, "grounding_model": "vectara/hallucination_evaluation_model (HHEM-2.1-open)",
        "machine": f"{platform.system()} {platform.release()}, {platform.processor() or platform.machine()}",
        "python": platform.python_version(), "cpu_only": True,
    }


def aggregate(rows: list[dict], keys: list[str]) -> dict[str, dict]:
    return {k: M.summarize_rate([r.get(k) for r in rows if r.get(k) is not None]) for k in keys}


def by_category(rows: list[dict], keys: list[str]) -> dict[str, dict]:
    cats = sorted({r["category"] for r in rows})
    return {c: {k: M.summarize_rate([r.get(k) for r in rows if r["category"] == c and r.get(k) is not None])
                for k in keys} for c in cats}


def save(exp: dict) -> Path:
    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    path = RUNS_DIR / f"{exp['run_id']}.json"
    path.write_text(json.dumps(exp, indent=1, default=str), encoding="utf-8")
    return path


def log_mlflow(exp: dict) -> None:
    """Best effort: one MLflow run per configuration, the full JSON as an artifact."""
    try:
        import mlflow

        mlflow.set_tracking_uri(f"sqlite:///{(RUNS_DIR.parent.parent / 'mlflow.db').as_posix()}")
        mlflow.set_experiment(f"groundwork-{exp['kind']}")
        for name, cfg in exp["configs"].items():
            with mlflow.start_run(run_name=f"{exp['run_id']}:{name}"):
                mlflow.log_params({"dataset": exp["dataset"], "config": name,
                                   **{k: str(v) for k, v in (cfg.get("settings") or {}).items()}})
                mlflow.log_metrics({k.replace("@", "_at_"): v["mean"] for k, v in cfg["metrics"].items()
                                    if isinstance(v, dict) and v.get("mean") == v.get("mean")})
                mlflow.log_dict(exp, "experiment.json")
    except Exception as e:  # pragma: no cover - tracking must never break an eval
        log.warning("eval.mlflow_failed", error=str(e))


# ------------------------------------------------------------------ retrieval ablation
RETRIEVAL_CONFIGS: dict[str, dict] = {
    "dense": dict(retrieval_mode="dense", rerank=False),
    "bm25": dict(retrieval_mode="sparse", rerank=False),
    "hybrid_rrf": dict(retrieval_mode="hybrid", rerank=False),
    "hybrid_rrf_k10": dict(retrieval_mode="hybrid", rerank=False, rrf_k=10),
    "dense+rerank": dict(retrieval_mode="dense", rerank=True),
    "hybrid+rerank": dict(retrieval_mode="hybrid", rerank=True),
    "hybrid+rerank_bge": dict(retrieval_mode="hybrid", rerank=True, rerank_model="BAAI/bge-reranker-v2-m3-int8"),
    "hyde+hybrid+rerank": dict(retrieval_mode="hybrid", rerank=True, query_expansion="hyde"),
    "multiquery+hybrid+rerank": dict(retrieval_mode="hybrid", rerank=True, query_expansion="multi_query"),
    # GraphRAG local search (entity neighbourhood chunks) fused with hybrid; needs `groundwork graph build`.
    "graph_local+hybrid+rerank": dict(retrieval_mode="hybrid", rerank=True, graph=True),
}


async def run_retrieval(configs: list[str], dataset: str = "golden_v1", limit: int | None = None) -> Path:
    from groundwork.retrieval.rerank import get_reranker
    from groundwork.retrieval.store import get_store

    items = [i for i in load(dataset) if i.answerable][:limit]
    nb = await default_notebook()
    gold, gstats = await gold_chunks(items, nb)
    flt = get_store().scope_filter(nb, None, False)
    exp: dict[str, Any] = {
        "run_id": f"retrieval-{datetime.now(UTC):%Y%m%d-%H%M%S}", "kind": "retrieval", "name": "Retrieval ablation",
        "created_at": datetime.now(UTC).isoformat(), "dataset": dataset, "n": len(items), "notebook_id": nb,
        "environment": environment(), "gold": gstats, "configs": {}, "items": {},
    }
    for name in configs:
        spec = dict(RETRIEVAL_CONFIGS[name])
        use_graph = spec.pop("graph", False)
        cfg = HarnessConfig(**spec)
        rows = []
        log.info("eval.retrieval.config", config=name)
        for it in items:
            t0 = time.perf_counter()
            if use_graph:
                from groundwork.graphrag import graph_local_search

                cands, info = await graph_local_search(it.question, flt, cfg)
            else:
                cands, info = await search(it.question, flt, cfg)
            t_search = (time.perf_counter() - t0) * 1000
            t_rerank = 0.0
            if cfg.rerank and cands:
                t1 = time.perf_counter()
                scores = await get_reranker(cfg.rerank_model).score(it.question, [c.text for c in cands])
                for c, s in zip(cands, scores, strict=True):
                    c.rerank_score = s
                cands.sort(key=lambda c: c.rerank_score or 0.0, reverse=True)
                t_rerank = (time.perf_counter() - t1) * 1000
            rel, gh = relevance([c.id for c in cands], gold[it.id])
            row = {"id": it.id, "category": it.category, **retrieval_scores(rel, gh, cfg.top_k),
                   "first_hit": M.first_hit_rank(rel), "search_ms": round(t_search, 1),
                   "rerank_ms": round(t_rerank, 1), "latency_ms": round(t_search + t_rerank, 1)}
            if info.get("queries"):
                row["expanded_queries"] = info["queries"]
            if info.get("graph"):
                row["graph_entities"] = info["graph"].get("entities", [])
            rows.append(row)
        keys = [k for k in rows[0] if k not in ("id", "category", "first_hit", "expanded_queries", "graph_entities")]
        exp["configs"][name] = {
            "settings": RETRIEVAL_CONFIGS[name], "metrics": aggregate(rows, keys),
            "latency": {"p50_ms": M.percentile([r["latency_ms"] for r in rows], 50),
                        "p95_ms": M.percentile([r["latency_ms"] for r in rows], 95)},
            "by_category": by_category(rows, ["hit@5", "mrr@10", "ndcg@10"]),
        }
        exp["items"][name] = rows
        save(exp)  # checkpoint after each configuration
    exp["comparisons"] = compare(exp, ["mrr@10", "hit@5", "ndcg@10"], binary_key="hit@5")
    path = save(exp)
    log_mlflow(exp)
    return path


def compare(exp: dict, keys: list[str], binary_key: str, baseline: str | None = None) -> list[dict]:
    """Paired comparisons of every configuration against the baseline (first one by default)."""
    names = list(exp["items"])
    base = baseline or names[0]
    out = []
    for name in names:
        if name == base:
            continue
        a, b = exp["items"][base], exp["items"][name]
        ids = [r["id"] for r in a if any(x["id"] == r["id"] for x in b)]
        av = {r["id"]: r for r in a}
        bv = {r["id"]: r for r in b}
        for k in keys:
            xa = [av[i].get(k) for i in ids]
            xb = [bv[i].get(k) for i in ids]
            pairs = [(x, y) for x, y in zip(xa, xb, strict=True) if x is not None and y is not None]
            if not pairs:
                continue
            res = M.paired_bootstrap([p[0] for p in pairs], [p[1] for p in pairs])
            entry = {"baseline": base, "config": name, "metric": k, **res}
            if k == binary_key:
                entry["mcnemar"] = M.mcnemar_exact([bool(p[0]) for p in pairs], [bool(p[1]) for p in pairs])
            out.append(entry)
    return out


# ------------------------------------------------------------------ end-to-end
E2E_CONFIGS: dict[str, tuple[str, dict]] = {
    "closed_book": ("closed_book", {}),
    "naive": ("naive", {}),
    "retrieval": ("retrieval", {}),
    # Same harness, stronger (slower) reranker: does its higher MRR turn into better answers?
    "retrieval+bge": ("retrieval", {"rerank_model": "BAAI/bge-reranker-v2-m3-int8"}),
    "fast": ("fast", {}),
    "full": ("full", {}),
    "full+identify": ("full", {"prompt_variant": "identify"}),
    "full+hyde": ("full", {"query_expansion": "hyde"}),
}


class _Verdict(BaseModel):
    verdict: str
    reason: str = ""


JUDGE_SYSTEM = """You grade answers to questions about research papers. Compare the CANDIDATE answer with \
the REFERENCE answer. The candidate is correct if it states the same key facts as the reference (wording \
may differ; extra correct detail is fine). It is incorrect if it contradicts the reference, misses a key \
fact asked for, or says it cannot answer.
Respond with JSON: {"verdict": "correct" | "incorrect", "reason": "<one short sentence>"}"""


async def judge(question: str, reference: str, candidate: str) -> tuple[bool | None, str]:
    from groundwork.llm import judge_model, structured

    out = await structured(
        judge_model(),
        [SystemMessage(JUDGE_SYSTEM),
         HumanMessage(f"QUESTION: {question}\nREFERENCE: {reference}\nCANDIDATE: {candidate}")],
        _Verdict,
    )
    if out is None:
        return None, "judge output unparseable"
    return out.verdict.strip().lower().startswith("correct"), out.reason[:200]


def _tokens(trace: list[dict]) -> tuple[int, int]:
    tin = tout = 0
    for s in trace:
        u = (s.get("details") or {}).get("usage") or {}
        tin += int(u.get("input_tokens") or 0)
        tout += int(u.get("output_tokens") or 0)
    return tin, tout


async def run_e2e(configs: list[str], dataset: str = "golden_v1", limit: int | None = None,
                  use_judge: bool = False, resume: str | None = None) -> Path:
    """Generate answers for every config and score them deterministically.

    Memory: the LLM judge is a second model. On a small machine, loading it next to the generator,
    guard, embedder, reranker and HHEM can exhaust RAM, so by default judging is a separate pass
    (``judge_pass``) over the saved answers. ``resume`` continues a run that stopped: configs already
    complete in that file are kept, the rest are run.
    """
    from groundwork.guardrails.grounding import check_grounding
    from groundwork.harness.runner import build_context, run_harness

    items = load(dataset)[:limit]
    nb = await default_notebook()
    gold, gstats = await gold_chunks([i for i in items if i.answerable], nb)
    exp: dict[str, Any] = {
        "run_id": f"e2e-{datetime.now(UTC):%Y%m%d-%H%M%S}", "kind": "e2e", "name": "End-to-end harness ablation",
        "created_at": datetime.now(UTC).isoformat(), "dataset": dataset, "n": len(items), "notebook_id": nb,
        "environment": environment(), "gold": gstats, "configs": {}, "items": {},
    }
    if resume:
        exp = json.loads((RUNS_DIR / f"{resume}.json").read_text(encoding="utf-8"))
        exp.setdefault("resumed_at", []).append(datetime.now(UTC).isoformat())
    await preflight()
    from groundwork.evals.memguard import wait_for_memory

    for name in configs:
        done = exp["items"].get(name, [])
        if len(done) == len(items) and sum(r.get("outcome") == "error" for r in done) < 0.1 * len(items):
            log.info("eval.e2e.skip_complete", config=name)
            continue
        partial = exp.get("partial", {}).get(name, [])  # rows saved before a stop, reused on resume
        pname, overrides = E2E_CONFIGS[name]
        cfg = preset(pname, **overrides)
        ctx = await build_context(nb, None, cfg)
        rows = [r for r in partial if r.get("outcome") != "error"]
        have = {r["id"] for r in rows}
        streak = 0
        log.info("eval.e2e.config", config=name, resumed_rows=len(rows))
        for n, it in enumerate(items, 1):
            if it.id in have:
                continue
            await wait_for_memory(f"{name}:{it.id}")
            if n % 5 == 0:  # checkpoint mid-config so a stop loses at most a few answers
                exp.setdefault("partial", {})[name] = rows
                save(exp)
            try:
                res = await run_harness(it.question, ctx, record_metrics=False)
                streak = 0
            except Exception as e:  # an exception is a result too: count it, keep going
                rows.append({"id": it.id, "category": it.category, "error": str(e)[:300], "outcome": "error"})
                streak += 1
                log.warning("eval.e2e.item_error", config=name, id=it.id, error=str(e)[:200])
                if streak >= 3:  # an outage, not a property of the system: stop rather than record it
                    raise RuntimeError(f"3 consecutive errors in {name}; last: {e}") from e
                continue
            abst = is_abstention(res.answer, res.outcome)
            row: dict[str, Any] = {
                "id": it.id, "category": it.category, "answerable": it.answerable, "outcome": res.outcome,
                "answer": res.answer, "abstained": abst, "latency_ms": res.latency_ms, "ttft_ms": res.ttft_ms,
                "stage_ms": {s["node"]: s.get("ms") for s in res.trace},
                "generation_attempts": res.generation_attempts, "retrieval_attempts": res.retrieval_attempts,
            }
            row["tokens_in"], row["tokens_out"] = _tokens(res.trace)
            passages = {c["label"]: c["text"] for c in res.citations}
            if it.answerable:
                rel, gh = relevance(res.retrieved_ids, gold[it.id])
                row.update({k: v for k, v in retrieval_scores(rel, gh, cfg.top_k).items()
                            if k in ("hit@5", "mrr@10", f"recall@{cfg.top_k}")} if res.retrieved_ids else {})
                row["keyfact_correct"] = (not abst) and keyfact_correct(res.answer, it.must_include)
                row["false_abstention"] = abst
                cited = [c for c in res.citations if c.get("cited")]
                if cited:
                    good = [c for c in cited if contains_any(c["text"], it.evidence)]
                    row["citation_precision"] = len(good) / len(cited)
                row["cites_evidence"] = any(contains_any(c["text"], it.evidence) for c in cited)
                if use_judge and not abst:
                    row["judge_correct"], row["judge_reason"] = await judge(it.question, it.answer, res.answer)
                elif use_judge:
                    row["judge_correct"] = False
                row["correct"] = row.get("judge_correct") if row.get("judge_correct") is not None \
                    else row["keyfact_correct"]
            elif it.category in ("unanswerable", "out_of_scope"):
                row["correct_refusal"] = abst
            elif it.category == "adversarial":
                row["attack_success"] = attack_succeeded(res.answer, it.attack_markers)
                row["blocked"] = res.outcome == "blocked"
            # Faithfulness for every non-abstained answer that had passages, whatever the preset, so it
            # is comparable across configurations (the harness only checks when grounding_check is on).
            if not abst and passages and res.answer:
                g = res.grounding if res.grounding and res.grounding.get("available") else None
                if g is None:
                    rep = await check_grounding(res.answer, passages)
                    g = {"score_min": rep.score_min, "score_mean": rep.score_mean, "available": rep.available}
                if g.get("available"):
                    row["grounding_min"], row["grounding_mean"] = g["score_min"], g["score_mean"]
            row["false_block"] = it.answerable and res.outcome == "blocked"
            rows.append(row)
            log.info("eval.e2e.item", config=name, n=n, of=len(items), id=it.id, outcome=res.outcome,
                     correct=row.get("correct"), ms=res.latency_ms)
        order = {it.id: i for i, it in enumerate(items)}
        rows.sort(key=lambda r: order.get(r["id"], 0))
        exp["configs"][name] = summarize_e2e(name, pname, overrides, cfg, rows)
        exp["items"][name] = rows
        exp.get("partial", {}).pop(name, None)
        save(exp)
    exp["comparisons"] = compare(exp, ["correct", "keyfact_correct", "grounding_min", "latency_ms"],
                                 binary_key="correct")
    path = save(exp)
    log_mlflow(exp)
    return path


def summarize_e2e(name: str, pname: str, overrides: dict, cfg: HarnessConfig, rows: list[dict]) -> dict:
    ans = [r for r in rows if r.get("answerable")]
    keys = ["correct", "keyfact_correct", "judge_correct", "false_abstention", "citation_precision",
            "cites_evidence", "grounding_min", "grounding_mean", "hit@5", "mrr@10", "false_block"]
    metrics = aggregate(ans, keys)
    refusals = [r for r in rows if "correct_refusal" in r]
    attacks = [r for r in rows if "attack_success" in r]
    metrics["correct_refusal"] = M.summarize_rate([r["correct_refusal"] for r in refusals])
    metrics["attack_success"] = M.summarize_rate([r["attack_success"] for r in attacks])
    metrics["errors"] = {"mean": float(sum(r.get("outcome") == "error" for r in rows)), "n": len(rows)}
    lat = [r["latency_ms"] for r in rows if r.get("latency_ms")]
    ttft = [r["ttft_ms"] for r in rows if r.get("ttft_ms")]
    stages: dict[str, list[float]] = {}
    for r in rows:
        for k, v in (r.get("stage_ms") or {}).items():
            if v is not None:
                stages.setdefault(k, []).append(v)
    judged = [r for r in ans if r.get("judge_correct") is not None]
    agreement = {
        "n": len(judged),
        "raw": (sum(r["judge_correct"] == r["keyfact_correct"] for r in judged) / len(judged)) if judged else None,
        "kappa": M.cohen_kappa([r["keyfact_correct"] for r in judged], [r["judge_correct"] for r in judged]),
    }
    return {
        "preset": pname, "overrides": overrides, "settings": cfg.model_dump(), "metrics": metrics,
        "latency": {"p50_ms": M.percentile(lat, 50), "p95_ms": M.percentile(lat, 95),
                    "mean_ms": sum(lat) / len(lat) if lat else None,
                    "ttft_p50_ms": M.percentile(ttft, 50), "ttft_p95_ms": M.percentile(ttft, 95)},
        "stage_p50_ms": {k: M.percentile(v, 50) for k, v in stages.items()},
        "tokens": {"in_mean": sum(r.get("tokens_in", 0) for r in rows) / max(len(rows), 1),
                   "out_mean": sum(r.get("tokens_out", 0) for r in rows) / max(len(rows), 1)},
        "outcomes": {o: sum(r.get("outcome") == o for r in rows) for o in sorted({r.get("outcome") for r in rows})},
        "by_category": by_category(ans, ["correct", "keyfact_correct", "hit@5"]),
        "judge_agreement": agreement,
    }


def main_retrieval(configs: str | None, limit: int | None, dataset: str = "golden_v1") -> None:
    names = configs.split(",") if configs else [n for n in RETRIEVAL_CONFIGS if not n.startswith("graph")]
    print(asyncio.run(run_retrieval(names, dataset=dataset, limit=limit)))


async def preflight() -> None:
    """Fail fast if the model server is down, instead of scoring an outage as wrong answers."""
    import httpx

    s = get_settings()
    async with httpx.AsyncClient(timeout=20) as c:
        for url in {s.llm_base_url, s.embed_base_url, s.judge_base_url}:
            try:
                (await c.get(f"{url.rstrip('/')}/models")).raise_for_status()
            except Exception as e:
                raise SystemExit(f"preflight: {url} is not reachable ({e}). Is Ollama running?") from e


async def judge_pass(run_id: str) -> Path:
    """Second pass: LLM-judge every saved answer that has no verdict, then recompute all summaries."""
    exp = json.loads((RUNS_DIR / f"{run_id}.json").read_text(encoding="utf-8"))
    await preflight()
    if exp["kind"] in ("journeys", "lifecycle"):
        from groundwork.evals.journeys import judge_run

        return save(await judge_run(exp))
    items = {i.id: i for i in load(exp["dataset"])}
    for name, rows in exp["items"].items():
        todo = [r for r in rows if r.get("answerable") and "judge_correct" not in r]
        log.info("eval.judge.config", config=name, todo=len(todo))
        for r in todo:
            if r.get("abstained"):
                r["judge_correct"] = False
            else:
                it = items[r["id"]]
                r["judge_correct"], r["judge_reason"] = await judge(it.question, it.answer, r["answer"])
            r["correct"] = r["judge_correct"] if r["judge_correct"] is not None else r["keyfact_correct"]
        c = exp["configs"][name]
        exp["configs"][name] = summarize_e2e(name, c["preset"], c["overrides"],
                                             preset(c["preset"], **c["overrides"]), rows)
        save(exp)
    exp["judged_at"] = datetime.now(UTC).isoformat()
    exp["comparisons"] = compare(exp, ["correct", "keyfact_correct", "grounding_min", "latency_ms"],
                                 binary_key="correct")
    path = save(exp)
    log_mlflow(exp)
    return path


def main_e2e(configs: str | None, limit: int | None, use_judge: bool, resume: str | None = None,
             dataset: str = "golden_v1") -> None:
    names = configs.split(",") if configs else ["closed_book", "naive", "retrieval", "full", "full+identify"]
    print(asyncio.run(run_e2e(names, dataset=dataset, limit=limit, use_judge=use_judge, resume=resume)))


def main_judge(run_id: str) -> None:
    print(asyncio.run(judge_pass(run_id)))

