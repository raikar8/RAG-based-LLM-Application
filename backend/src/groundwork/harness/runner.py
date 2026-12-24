"""Runs one question through the harness and turns the LangGraph stream into app events.

Shared by the chat API, the Harness Lab and the offline eval runner, so what is evaluated is exactly
what users get.
"""

from __future__ import annotations

import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select

from groundwork.db import Source, session
from groundwork.harness.config import HarnessConfig, HarnessContext
from groundwork.harness.graph import get_graph
from groundwork.observability import tracing
from groundwork.observability.metrics import (
    RAG_GROUNDING,
    RAG_GUARD,
    RAG_LATENCY,
    RAG_REGENERATIONS,
    RAG_REQUESTS,
    RAG_RETRIEVAL_ATTEMPTS,
    RAG_TOP_SCORE,
    RAG_TTFT,
)

EventSink = Callable[[str, dict[str, Any]], Awaitable[None]]
TOKEN_NODES = {"generate", "chitchat"}


@dataclass
class RunResult:
    answer: str
    outcome: str
    citations: list[dict]
    trace: list[dict]
    route: str = ""
    standalone_question: str = ""
    grounding: dict | None = None
    citation_report: dict | None = None
    guard_flags: list[dict] = field(default_factory=list)
    stage_ms: dict = field(default_factory=dict)
    latency_ms: float = 0.0
    ttft_ms: float | None = None
    retrieval_attempts: int = 0
    generation_attempts: int = 0
    candidates: list[dict] = field(default_factory=list)  # top retrieved (brief), for evals
    retrieved_ids: list[str] = field(default_factory=list)  # chunk ids in final ranked order

    @property
    def top_rerank_score(self) -> float | None:
        scores = [c["rerank_score"] for c in self.candidates if c.get("rerank_score") is not None]
        return max(scores) if scores else None

    def to_public(self) -> dict[str, Any]:
        return {
            "answer": self.answer,
            "outcome": self.outcome,
            "citations": self.citations,
            "route": self.route,
            "standalone_question": self.standalone_question,
            "grounding": self.grounding,
            "citation_report": self.citation_report,
            "guard_flags": self.guard_flags,
            "stage_ms": self.stage_ms,
            "latency_ms": self.latency_ms,
            "ttft_ms": self.ttft_ms,
            "retrieval_attempts": self.retrieval_attempts,
            "generation_attempts": self.generation_attempts,
        }


async def build_context(
    notebook_id: str, source_ids: list[str] | None, config: HarnessConfig, history: list[dict] | None = None
) -> HarnessContext:
    async with session() as db:
        rows = (
            await db.execute(
                select(Source).where(Source.notebook_id == notebook_id, Source.active_version > 0)
            )
        ).scalars().all()
    ready = list(rows)  # active_version > 0 means the source has a fully indexed, searchable version
    if source_ids is not None:
        ready = [r for r in ready if r.id in source_ids]
    return HarnessContext(
        notebook_id=notebook_id,
        source_ids=[r.id for r in ready] if source_ids is not None else None,
        config=config,
        source_titles={r.id: r.title for r in ready},
        source_guides={r.id: (r.guide or {}).get("summary", "") for r in ready if r.guide},
        history=history or [],
    )


async def run_harness(
    question: str,
    ctx: HarnessContext,
    *,
    sink: EventSink | None = None,
    message_id: str | None = None,
    record_metrics: bool = True,
) -> RunResult:
    async def emit(kind: str, data: dict[str, Any]) -> None:
        if sink is not None:
            await sink(kind, data)

    graph = get_graph()
    t0 = time.perf_counter()
    trace: list[dict] = []
    final: dict[str, Any] = {}
    run_config: dict[str, Any] = {
        "callbacks": tracing.callbacks_for(message_id),
        "metadata": {"notebook_id": ctx.notebook_id, "message_id": message_id},
        "run_name": "groundwork-harness",
        "recursion_limit": 40,
    }
    async for mode, data in graph.astream(
        {"question": question}, config=run_config, context=ctx, stream_mode=["custom", "messages", "values"]
    ):
        if mode == "custom":
            if data.get("type") == "step":
                if data.get("status") == "end":
                    trace.append({k: v for k, v in data.items() if k != "type"})
                await emit("step", data)
            elif data.get("type") == "answer_reset":
                await emit("answer_reset", data)
        elif mode == "messages":
            chunk, meta = data
            if meta.get("langgraph_node") in TOKEN_NODES and getattr(chunk, "content", None):
                await emit("token", {"text": str(chunk.content)})
        elif mode == "values":
            final = data

    latency = (time.perf_counter() - t0) * 1000
    cands = final.get("candidates") or []
    result = RunResult(
        answer=final.get("answer", ""),
        outcome=final.get("outcome", "error"),
        citations=final.get("citations", []),
        trace=trace,
        route=final.get("route", ""),
        standalone_question=final.get("standalone_question", ""),
        grounding=final.get("grounding"),
        citation_report=final.get("citation_report"),
        guard_flags=final.get("guard_flags", []),
        stage_ms=final.get("stage_ms", {}),
        latency_ms=round(latency, 1),
        ttft_ms=final.get("ttft_ms"),
        retrieval_attempts=final.get("retrieval_attempts", 0),
        generation_attempts=final.get("generation_attempts", 0),
        candidates=[c.brief() for c in cands[:20]],
        retrieved_ids=[c.id for c in cands],
    )
    if record_metrics:
        RAG_REQUESTS.labels(outcome=result.outcome, route=result.route or "none").inc()
        RAG_LATENCY.observe(latency / 1000)
        if result.ttft_ms:
            RAG_TTFT.observe(result.ttft_ms / 1000)
        if result.top_rerank_score is not None:
            RAG_TOP_SCORE.observe(result.top_rerank_score)
        if result.grounding and result.grounding.get("available"):
            RAG_GROUNDING.observe(result.grounding["score_min"])
        if result.retrieval_attempts:
            RAG_RETRIEVAL_ATTEMPTS.observe(result.retrieval_attempts)
        if result.generation_attempts > 1:
            RAG_REGENERATIONS.inc(result.generation_attempts - 1)
        for f in result.guard_flags:
            RAG_GUARD.labels(guard=f["guard"], stage=f["stage"]).inc()
    return result
