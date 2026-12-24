"""Global-question eval: hybrid RAG vs source-guide summaries vs GraphRAG global search.

Global questions ("what themes connect these papers?") have no gold answer, so arms are compared
pairwise by an LLM judge on the four criteria of Edge et al. 2024 (GraphRAG): comprehensiveness,
diversity, empowerment, and directness. Every pair is judged twice with the answers swapped; a win
counts only if the judge picks the same answer in both orders, otherwise it is a tie. That removes
the position bias that inflated earlier win-rate claims (see the GraphRAG lesson).

Arms (same generator, qwen3.5:4b, for all three):
  * rag     - the production harness (full preset): hybrid search + rerank over chunks.
  * guides  - one 500-700 character study guide per source (a hierarchical summary, RAPTOR-style top
              level), answered with the same prompt as GraphRAG global.
  * graph   - GraphRAG global search: the community reports most similar to the question.
Also recorded per answer: latency, and HHEM groundedness against the context that arm was given.
"""

from __future__ import annotations

import asyncio
import itertools
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import yaml
from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel

from groundwork.evals.runner import default_notebook, environment, save
from groundwork.logging import get_logger

log = get_logger(__name__)
DATASET = Path(__file__).resolve().parents[3] / "evals" / "datasets" / "global_v1.yaml"
CRITERIA = ["comprehensiveness", "diversity", "empowerment", "directness"]

PAIR_SYSTEM = """You compare two answers to a broad question about a collection of research papers.
Judge each criterion separately:
- comprehensiveness: how much of the question's scope the answer covers, with detail.
- diversity: how many distinct perspectives, papers and insights it brings.
- empowerment: how well it helps the reader understand the topic and judge for themselves.
- directness: how specifically and concisely it answers the question.
For each criterion answer "A", "B" or "tie". Ignore answer order and length on their own.
Respond with JSON: {"comprehensiveness": "...", "diversity": "...", "empowerment": "...", \
"directness": "...", "reason": "<one sentence>"}"""


class _Pair(BaseModel):
    comprehensiveness: str
    diversity: str
    empowerment: str
    directness: str
    reason: str = ""


async def _arm_rag(question: str, ctx) -> dict[str, Any]:
    from groundwork.harness.runner import run_harness

    res = await run_harness(question, ctx, record_metrics=False)
    return {"answer": res.answer, "context": {c["label"]: c["text"] for c in res.citations},
            "latency_ms": res.latency_ms, "outcome": res.outcome}


async def _arm_guides(question: str, ctx) -> dict[str, Any]:
    from groundwork.graphrag import GLOBAL_SYSTEM
    from groundwork.llm import chat_model

    t0 = time.perf_counter()
    reports = [f"{ctx.source_titles[s]}: {g}" for s, g in ctx.source_guides.items()]
    body = "\n\n".join(f"[C{i + 1}] {r}" for i, r in enumerate(reports))
    msg = await chat_model(streaming=False).ainvoke(
        [SystemMessage(GLOBAL_SYSTEM), HumanMessage(f"Community reports:\n{body}\n\nQuestion: {question}")])
    return {"answer": str(msg.content).strip(), "context": {f"C{i + 1}": r for i, r in enumerate(reports)},
            "latency_ms": (time.perf_counter() - t0) * 1000}


async def _arm_graph(question: str, ctx) -> dict[str, Any]:
    from groundwork.graphrag import graph_global_answer

    t0 = time.perf_counter()
    out = await graph_global_answer(question)
    return {"answer": out["answer"], "context": {f"C{i + 1}": r for i, r in enumerate(out["reports"])},
            "latency_ms": (time.perf_counter() - t0) * 1000, "error": out.get("error")}


ARMS = {"rag": _arm_rag, "guides": _arm_guides, "graph": _arm_graph}


def _norm(v: str) -> str:
    v = (v or "").strip().upper()
    return v if v in ("A", "B") else "TIE"


async def _judge(question: str, a: str, b: str) -> _Pair | None:
    from groundwork.llm import judge_model, structured

    return await structured(judge_model(), [SystemMessage(PAIR_SYSTEM), HumanMessage(
        f"QUESTION: {question}\n\nANSWER A:\n{a}\n\nANSWER B:\n{b}")], _Pair)


async def run(limit: int | None = None) -> Path:
    from groundwork.guardrails.grounding import check_grounding
    from groundwork.harness.config import preset
    from groundwork.harness.runner import build_context

    qs = yaml.safe_load(DATASET.read_text(encoding="utf-8"))["questions"][:limit]
    nb = await default_notebook()
    ctx = await build_context(nb, None, preset("full"))
    answers: dict[str, dict[str, dict]] = {a: {} for a in ARMS}
    for arm, fn in ARMS.items():
        log.info("eval.global.arm", arm=arm)
        for q in qs:
            try:
                r = await fn(q["question"], ctx)
            except Exception as e:  # noqa: BLE001 - record and continue
                r = {"answer": "", "context": {}, "latency_ms": None, "error": str(e)[:300]}
            if r["answer"] and r["context"]:
                rep = await check_grounding(r["answer"], r["context"])
                r["grounding_min"], r["grounding_mean"] = rep.score_min, rep.score_mean
            r.pop("context", None)
            answers[arm][q["id"]] = r
    pairs = []
    for x, y in itertools.combinations(ARMS, 2):
        for q in qs:
            ax, ay = answers[x][q["id"]]["answer"], answers[y][q["id"]]["answer"]
            if not ax or not ay:
                continue
            j1, j2 = await _judge(q["question"], ax, ay), await _judge(q["question"], ay, ax)
            row: dict[str, Any] = {"id": q["id"], "a": x, "b": y, "reason": j1.reason if j1 else ""}
            for c in CRITERIA:
                v1 = _norm(getattr(j1, c)) if j1 else "TIE"
                v2 = {"A": "B", "B": "A"}.get(_norm(getattr(j2, c)) if j2 else "TIE", "TIE")  # un-swap
                row[c] = v1 if v1 == v2 else "TIE"
                row[f"{c}_raw"] = [v1, v2]
            pairs.append(row)
    summary: dict[str, Any] = {}
    for x, y in itertools.combinations(ARMS, 2):
        rows = [p for p in pairs if p["a"] == x and p["b"] == y]
        summary[f"{x} vs {y}"] = {c: {"wins_a": sum(p[c] == "A" for p in rows),
                                      "wins_b": sum(p[c] == "B" for p in rows),
                                      "ties": sum(p[c] == "TIE" for p in rows),
                                      "order_flips": sum(p[f"{c}_raw"][0] != p[f"{c}_raw"][1] for p in rows)}
                                  for c in CRITERIA} | {"n": len(rows)}
    lat = {a: sorted(v["latency_ms"] for v in answers[a].values() if v.get("latency_ms")) for a in ARMS}
    exp = {
        "run_id": f"global-{datetime.now(UTC):%Y%m%d-%H%M%S}", "kind": "global",
        "name": "Global questions: RAG vs source guides vs GraphRAG", "created_at": datetime.now(UTC).isoformat(),
        "dataset": "global_v1", "n": len(qs), "notebook_id": nb, "environment": environment(),
        "arms": list(ARMS), "criteria": CRITERIA, "answers": answers, "pairs": pairs, "summary": summary,
        "latency_p50_ms": {a: (v[len(v) // 2] if v else None) for a, v in lat.items()},
        "grounding_min_mean": {a: (sum(g) / len(g) if (g := [r["grounding_min"] for r in answers[a].values()
                                                              if r.get("grounding_min") is not None]) else None)
                               for a in ARMS},
    }
    return save(exp)


def main(limit: int | None = None) -> None:
    print(asyncio.run(run(limit)))
