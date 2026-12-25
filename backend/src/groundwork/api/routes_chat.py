"""Conversations, streaming answers (SSE), feedback, and stateless harness runs for the lab.

SSE event types sent to the browser:
  meta          {conversation_id, user_message_id, assistant_message_id}
  step          a harness node started / finished (with latency + details)
  answer_reset  the model is (re)generating the answer: clear the visible draft
  token         {text}: a chunk of the answer
  final         the full result (answer, outcome, citations, grounding, latencies)
  error         {message}
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select
from sse_starlette.sse import EventSourceResponse

from groundwork.api.schemas import AskIn, ConversationOut, FeedbackIn, MessageOut
from groundwork.db import Conversation, Feedback, Message, Notebook, QueryLog, index_version, session
from groundwork.guardrails.pii import redact
from groundwork.harness.runner import build_context, run_harness
from groundwork.logging import get_logger
from groundwork.observability import tracing
from groundwork.observability.metrics import RAG_FEEDBACK, RAG_REQUESTS

router = APIRouter(prefix="/api", tags=["chat"])
log = get_logger(__name__)


@router.get("/notebooks/{notebook_id}/conversations", response_model=list[ConversationOut])
async def list_conversations(notebook_id: str):
    async with session() as db:
        rows = (
            await db.execute(
                select(Conversation).where(Conversation.notebook_id == notebook_id)
                .order_by(Conversation.created_at.desc())
            )
        ).scalars().all()
        return [ConversationOut.of(c) for c in rows]


@router.post("/notebooks/{notebook_id}/conversations", response_model=ConversationOut, status_code=201)
async def create_conversation(notebook_id: str):
    async with session() as db:
        if await db.get(Notebook, notebook_id) is None:
            raise HTTPException(404, "notebook not found")
        c = Conversation(notebook_id=notebook_id)
        db.add(c)
        await db.commit()
        await db.refresh(c)
        return ConversationOut.of(c, [])


@router.get("/conversations/{conversation_id}", response_model=ConversationOut)
async def get_conversation(conversation_id: str):
    async with session() as db:
        c = await db.get(Conversation, conversation_id)
        if c is None:
            raise HTTPException(404, "conversation not found")
        msgs = (
            await db.execute(select(Message).where(Message.conversation_id == conversation_id)
                             .order_by(Message.created_at))
        ).scalars().all()
        current = await index_version(db, c.notebook_id)
        return ConversationOut.of(c, [MessageOut.of(m, current) for m in msgs])


@router.delete("/conversations/{conversation_id}", status_code=204)
async def delete_conversation(conversation_id: str):
    async with session() as db:
        c = await db.get(Conversation, conversation_id)
        if c:
            await db.delete(c)
            await db.commit()


def _sse(queue: asyncio.Queue, task: asyncio.Task, request: Request) -> EventSourceResponse:
    async def gen():
        try:
            while True:
                if await request.is_disconnected():
                    task.cancel()
                    break
                try:
                    kind, data = await asyncio.wait_for(queue.get(), timeout=15)
                except TimeoutError:
                    yield {"event": "ping", "data": "{}"}
                    continue
                if kind == "__done__":
                    break
                yield {"event": kind, "data": json.dumps(data, default=str)}
        finally:
            if not task.done():
                task.cancel()

    return EventSourceResponse(gen())


@router.post("/conversations/{conversation_id}/ask")
async def ask(conversation_id: str, body: AskIn, request: Request):
    async with session() as db:
        convo = await db.get(Conversation, conversation_id)
        if convo is None:
            raise HTTPException(404, "conversation not found")
        notebook_id = convo.notebook_id
        prior = (
            await db.execute(select(Message).where(Message.conversation_id == conversation_id)
                             .order_by(Message.created_at))
        ).scalars().all()
        history = [{"role": m.role, "content": m.content} for m in prior][-6:]
        user_msg = Message(conversation_id=conversation_id, role="user", content=body.question)
        db.add(user_msg)
        if not prior:
            convo.title = body.question[:80]
        await db.commit()
        user_id = user_msg.id
    assistant_id = uuid.uuid4().hex
    cfg = body.harness_config()
    queue: asyncio.Queue = asyncio.Queue()

    async def sink(kind: str, data: dict[str, Any]) -> None:
        await queue.put((kind, data))

    started = time.perf_counter()

    async def log_failure(outcome: str) -> None:
        """Failed and abandoned questions are logged too: otherwise monitoring only ever sees successes."""
        RAG_REQUESTS.labels(outcome=outcome, route="none").inc()
        try:
            async with session() as db:
                db.add(QueryLog(notebook_id=notebook_id, message_id=assistant_id,
                                question=(await redact(body.question)).text, outcome=outcome,
                                latency_ms=(time.perf_counter() - started) * 1000))
                await db.commit()
        except Exception:
            log.exception("query_log.failed", outcome=outcome)

    async def work():
        await sink("meta", {"conversation_id": conversation_id, "user_message_id": user_id,
                            "assistant_message_id": assistant_id})
        try:
            ctx = await build_context(notebook_id, body.source_ids, cfg, history)
            result = await run_harness(body.question, ctx, sink=sink, message_id=assistant_id)
            async with session() as db:
                iv = await index_version(db, notebook_id, ctx.source_ids)
                db.add(Message(
                    id=assistant_id, conversation_id=conversation_id, role="assistant", content=result.answer,
                    citations=result.citations, trace=result.trace, harness_config=cfg.model_dump(),
                    outcome=result.outcome, index_version=iv, source_ids=ctx.source_ids or [],
                    latency_ms=result.latency_ms,
                ))
                masked_q = (await redact(body.question)).text  # never log raw PII
                masked_s = (await redact(result.standalone_question)).text if result.standalone_question else ""
                db.add(QueryLog(
                    notebook_id=notebook_id, message_id=assistant_id, question=masked_q,
                    standalone_question=masked_s, route=result.route, outcome=result.outcome,
                    n_candidates=len(result.retrieved_ids), top_rerank_score=result.top_rerank_score,
                    mean_rerank_score=(
                        sum(c["rerank_score"] for c in result.citations if c.get("rerank_score") is not None)
                        / max(1, sum(1 for c in result.citations if c.get("rerank_score") is not None))
                    ) if result.citations else None,
                    grounding_score=(result.grounding or {}).get("score_min"),
                    retrieval_attempts=result.retrieval_attempts, generation_attempts=result.generation_attempts,
                    latency_ms=result.latency_ms, ttft_ms=result.ttft_ms, stage_ms=result.stage_ms,
                    guard_flags=result.guard_flags,
                ))
                await db.commit()
            await sink("final", {**result.to_public(), "message_id": assistant_id, "index_version": iv})
        except asyncio.CancelledError:
            # The client went away (closed the tab, pressed Stop). Shielded so the row is written even
            # though this task is being cancelled.
            await asyncio.shield(log_failure("cancelled"))
            raise
        except Exception as e:
            log.exception("ask.failed", conversation_id=conversation_id)
            await log_failure("error")
            await sink("error", {"message": f"{type(e).__name__}: {e}"})
        finally:
            tracing.flush()
            await queue.put(("__done__", {}))

    task = asyncio.create_task(work())
    return _sse(queue, task, request)


@router.post("/notebooks/{notebook_id}/run")
async def run_stateless(notebook_id: str, body: AskIn, request: Request):
    """Run the harness without saving anything: used by the Harness Lab to compare presets."""
    cfg = body.harness_config()
    queue: asyncio.Queue = asyncio.Queue()

    async def sink(kind: str, data: dict[str, Any]) -> None:
        await queue.put((kind, data))

    async def work():
        try:
            ctx = await build_context(notebook_id, body.source_ids, cfg)
            result = await run_harness(body.question, ctx, sink=sink, record_metrics=False)
            await sink("final", {**result.to_public(), "trace": result.trace, "preset": body.preset,
                                 "config": cfg.model_dump()})
        except asyncio.CancelledError:
            raise
        except Exception as e:
            log.exception("run.failed")
            await sink("error", {"message": f"{type(e).__name__}: {e}"})
        finally:
            await queue.put(("__done__", {}))

    task = asyncio.create_task(work())
    return _sse(queue, task, request)


@router.post("/messages/{message_id}/feedback")
async def feedback(message_id: str, body: FeedbackIn):
    async with session() as db:
        if await db.get(Message, message_id) is None:
            raise HTTPException(404, "message not found")
        db.add(Feedback(message_id=message_id, rating=body.rating, comment=body.comment))
        await db.commit()
    RAG_FEEDBACK.labels(rating="up" if body.rating > 0 else "down").inc()
    tracing.score(message_id, "user_feedback", float(body.rating), body.comment)
    return {"ok": True}
