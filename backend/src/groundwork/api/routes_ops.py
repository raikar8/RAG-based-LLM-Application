"""Operational endpoints: health, config, monitoring summary, eval results."""

from __future__ import annotations

import asyncio
import json
import math
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException
from sqlalchemy import select, text

from groundwork.config import get_settings
from groundwork.db import Feedback, QueryLog, engine, session
from groundwork.harness.config import PRESETS
from groundwork.retrieval.store import get_store

router = APIRouter(prefix="/api", tags=["ops"])
BACKEND_ROOT = Path(__file__).resolve().parents[3]
EVAL_RUNS = BACKEND_ROOT / "evals" / "results" / "runs"


async def _probe(name: str, fn) -> dict:
    t0 = time.perf_counter()
    try:
        detail = await fn()
        return {"name": name, "ok": True, "ms": round((time.perf_counter() - t0) * 1000, 1), "detail": detail}
    except Exception as e:
        return {"name": name, "ok": False, "ms": round((time.perf_counter() - t0) * 1000, 1), "detail": str(e)[:200]}


async def _models_endpoint(base_url: str, want: str) -> str:
    async with httpx.AsyncClient(timeout=5) as c:
        r = await c.get(f"{base_url.rstrip('/')}/models")
        r.raise_for_status()
        ids = [m.get("id") for m in r.json().get("data", [])]
        if want not in ids:
            raise RuntimeError(f"server is up but model '{want}' is not available")
        return want


@router.get("/drift")
async def drift_latest():
    """Latest drift summary written by `groundwork drift` (null until the job has run once)."""
    from groundwork.drift import latest

    return latest()


@router.get("/health")
async def health():
    s = get_settings()

    async def db():
        async with engine().connect() as conn:
            await conn.execute(text("select 1"))
        return engine().dialect.name

    async def qdrant():
        cols = await get_store().client.get_collections()
        return f"{len(cols.collections)} collections"

    probes = [_probe("database", db), _probe("vector_store", qdrant),
              _probe("generator", lambda: _models_endpoint(s.llm_base_url, s.llm_model))]
    if s.embed_backend == "openai":
        probes.append(_probe("embeddings", lambda: _models_endpoint(s.embed_base_url, s.embed_model)))
    if s.safety_backend != "none":
        probes.append(_probe("safety_guard", lambda: _models_endpoint(s.safety_base_url, s.safety_model)))
    checks = list(await asyncio.gather(*probes))
    return {"ok": all(c["ok"] for c in checks), "checks": checks}


@router.get("/config")
async def config():
    s = get_settings()
    return {
        "env": s.env,
        "models": {
            "generator": {"model": s.llm_model, "server": s.llm_base_url},
            "embeddings": {"model": s.embed_model, "backend": s.embed_backend},
            "sparse": s.sparse_model,
            "reranker": {"model": s.rerank_model, "backend": s.rerank_backend},
            "injection_guard": s.injection_model,
            "safety_guard": {"model": s.safety_model, "backend": s.safety_backend},
            "grounding": s.grounding_model,
            "judge": s.judge_model,
        },
        "chunking": {"max_tokens": s.chunk_max_tokens, "tokenizer": s.chunk_tokenizer, "parser": s.parser},
        "vector_store": {"mode": "server" if s.qdrant_url else "embedded", "alias": s.qdrant_collection},
        "presets": PRESETS,
        "tracing": {"langfuse": s.langfuse_enabled, "host": s.langfuse_host or None},
    }


def _pct(values: list[float], p: float) -> float | None:
    if not values:
        return None
    v = sorted(values)
    return round(v[min(len(v) - 1, int(round(p * (len(v) - 1))))], 1)


@router.get("/monitoring/summary")
async def monitoring_summary(notebook_id: str | None = None, hours: int = 24 * 7):
    since = datetime.now(UTC) - timedelta(hours=hours)
    async with session() as db:
        q = select(QueryLog).where(QueryLog.created_at >= since)
        if notebook_id:
            q = q.where(QueryLog.notebook_id == notebook_id)
        rows = (await db.execute(q.order_by(QueryLog.created_at))).scalars().all()
        fb = (await db.execute(select(Feedback.rating).where(Feedback.created_at >= since))).scalars().all()
    outcomes: dict[str, int] = {}
    stages: dict[str, list[float]] = {}
    guards: dict[str, int] = {}
    for r in rows:
        outcomes[r.outcome] = outcomes.get(r.outcome, 0) + 1
        for k, v in (r.stage_ms or {}).items():
            stages.setdefault(k, []).append(v)
        for f in r.guard_flags or []:
            key = f"{f.get('guard')}:{f.get('stage')}"
            guards[key] = guards.get(key, 0) + 1
    lat = [r.latency_ms for r in rows]
    ttft = [r.ttft_ms for r in rows if r.ttft_ms]
    grounding = [r.grounding_score for r in rows if r.grounding_score is not None]
    top = [r.top_rerank_score for r in rows if r.top_rerank_score is not None]
    from groundwork.drift import latest as latest_drift

    drift = latest_drift()  # written by `groundwork drift` to data_dir/drift
    n = len(rows)
    return {
        "window_hours": hours,
        "questions": n,
        "outcomes": outcomes,
        "abstain_rate": round(outcomes.get("abstained", 0) / n, 3) if n else None,
        "latency_ms": {"p50": _pct(lat, 0.5), "p95": _pct(lat, 0.95)},
        "ttft_ms": {"p50": _pct(ttft, 0.5), "p95": _pct(ttft, 0.95)},
        "stage_ms_p50": {k: _pct(v, 0.5) for k, v in stages.items()},
        "grounding": {"mean": round(sum(grounding) / len(grounding), 3) if grounding else None,
                      "below_threshold": sum(1 for g in grounding if g < get_settings().grounding_threshold)},
        "top_rerank_score": {"p50": _pct(top, 0.5), "low_share": round(sum(1 for t in top if t < 0.1) / len(top), 3)
                             if top else None},
        "guard_flags": guards,
        "feedback": {"up": sum(1 for x in fb if x > 0), "down": sum(1 for x in fb if x < 0)},
        "recent": [
            {"question": r.question[:160], "outcome": r.outcome, "latency_ms": r.latency_ms,
             "grounding": r.grounding_score, "top_rerank": r.top_rerank_score, "at": r.created_at.isoformat()}
            for r in rows[-25:][::-1]
        ],
        "drift": drift,
    }


@router.get("/evals/runs")
async def eval_runs():
    if not EVAL_RUNS.exists():
        return []
    out = []
    for p in sorted(EVAL_RUNS.glob("*.json"), reverse=True):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
            out.append({"run_id": p.stem, "configs": list(d.get("configs") or d.get("arms") or []),
                        **{k: d.get(k) for k in ("kind", "name", "created_at", "dataset", "n")}})
        except Exception:
            continue
    return out


@router.get("/evals/runs/{run_id}")
async def eval_run(run_id: str):
    p = EVAL_RUNS / f"{Path(run_id).name}.json"
    if not p.exists():
        raise HTTPException(404, "run not found")
    return _finite(json.loads(p.read_text(encoding="utf-8")))


def _finite(x):
    """Run files may hold NaN (e.g. a mean over zero items); JSON has no NaN, so send null instead."""
    if isinstance(x, float):
        return x if math.isfinite(x) else None
    if isinstance(x, dict):
        return {k: _finite(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_finite(v) for v in x]
    return x


@router.get("/graphrag")
async def graph_summary(q: str | None = None):
    """GraphRAG index summary (for the lab): stats, largest communities, and entities matched in ``q``."""
    from groundwork import graphrag

    try:
        data = graphrag.load_graph()
    except FileNotFoundError:
        return {"built": False}
    reports_path = graphrag.graph_dir() / "communities.json"
    reports = json.loads(reports_path.read_text(encoding="utf-8")) if reports_path.exists() else {}
    by_index = {r["index"]: r["report"] for r in reports.values()}
    nodes = data["nodes"]
    degree: dict[str, int] = {}
    for e in data["edges"]:
        degree[e["a"]] = degree.get(e["a"], 0) + 1
        degree[e["b"]] = degree.get(e["b"], 0) + 1
    communities = [
        {"index": i, "size": len(m), "report": by_index.get(i, ""),
         "top": [nodes[n]["label"] for n in sorted(m, key=lambda n: -degree.get(n, 0))[:8]]}
        for i, m in enumerate(data["communities"][:12])
    ]
    out: dict = {"built": True, "stats": data["stats"], "communities": communities,
                 "top_entities": [{"label": nodes[n]["label"], "type": nodes[n]["type"], "degree": d,
                                   "papers": len(nodes[n]["sources"])}
                                  for n, d in sorted(degree.items(), key=lambda x: -x[1])[:15]]}
    if q:
        matched = graphrag.match_entities(q)
        nb: dict[str, list] = {m: [] for m in matched}
        for e in sorted(data["edges"], key=lambda e: -e["weight"]):
            for a, b in ((e["a"], e["b"]), (e["b"], e["a"])):
                if a in nb and len(nb[a]) < 6:
                    nb[a].append({"label": nodes[b]["label"], "relation": (e["descriptions"] or [""])[0],
                                  "weight": e["weight"]})
        out["match"] = [{"label": nodes[m]["label"], "type": nodes[m]["type"],
                         "description": (nodes[m]["descriptions"] or [""])[0], "papers": nodes[m]["sources"],
                         "chunks": len(nodes[m]["chunks"]), "neighbours": nb[m]} for m in matched]
    return out
