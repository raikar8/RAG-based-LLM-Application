"""Harness nodes. Each node is one layer of the harness around the generator model.

Every node is tagged with its role, using Birgitta Böckeler's harness vocabulary (martinfowler.com, 2026):
  * guide   - feedforward control: shapes what the model sees / does *before* it acts
  * sensor  - feedback control: checks what happened *after* an action, and can trigger a correction
  * tool    - a capability the harness calls (here: retrieval)
  * model   - the LLM call itself
and by method:
  * computational - deterministic code (cheap, predictable, testable)
  * inferential   - another model makes a judgement (flexible, but costs latency and can be wrong)

Each node emits "step" events (start/end, latency, details) on LangGraph's custom stream. The API
forwards them to the browser, which is how the UI shows the harness working live.
"""

from __future__ import annotations

import asyncio
import operator
import re
import time
from collections.abc import Awaitable, Callable
from functools import wraps
from typing import Annotated, Any, TypedDict

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langgraph.config import get_stream_writer
from langgraph.runtime import Runtime
from pydantic import BaseModel

from groundwork.config import get_settings
from groundwork.guardrails.citations import check_citations, ids_in, strip_invalid
from groundwork.guardrails.grounding import check_grounding
from groundwork.guardrails.injection import check_injection
from groundwork.guardrails.pii import redact
from groundwork.guardrails.safety import SafetyVerdict, moderate
from groundwork.harness import prompts as P
from groundwork.harness.config import HarnessContext
from groundwork.harness.search import search
from groundwork.llm import chat_model, structured
from groundwork.observability.metrics import RAG_STAGE
from groundwork.retrieval.rerank import get_reranker
from groundwork.retrieval.store import Candidate, get_store

BLOCKED_TEXT = "I can't help with that request. Please ask a question about the sources in this notebook."


def _merge_ms(a: dict, b: dict) -> dict:
    out = dict(a or {})
    for k, v in (b or {}).items():
        out[k] = round(out.get(k, 0.0) + v, 1)
    return out


class RagState(TypedDict, total=False):
    question: str
    standalone_question: str
    search_query: str
    route: str
    candidates: list[Candidate]
    passages: list[dict]
    retrieval_attempts: int
    generation_attempts: int
    draft: str
    regen_feedback: str
    answer: str
    citations: list[dict]
    grounding: dict | None
    citation_report: dict | None
    outcome: str
    ttft_ms: float | None
    queries_tried: Annotated[list[str], operator.add]
    guard_flags: Annotated[list[dict], operator.add]
    stage_ms: Annotated[dict, _merge_ms]


NODE_META: dict[str, dict[str, str]] = {
    "guard_input": dict(
        layer="guide",
        method="inferential",
        label="Input guardrails",
        explain="Prompt-injection classifier + Llama Guard safety check on the question.",
    ),
    "route": dict(
        layer="guide",
        method="computational",
        label="Router",
        explain="Cheap rules decide: small talk, notebook overview, or retrieval.",
    ),
    "condense": dict(
        layer="guide",
        method="inferential",
        label="Condense follow-up",
        explain="Rewrites a follow-up into a standalone question using the conversation.",
    ),
    "rewrite": dict(
        layer="guide",
        method="inferential",
        label="Query rewrite",
        explain="Nothing relevant was found, so the LLM proposes a better search query.",
    ),
    "retrieve": dict(
        layer="tool",
        method="computational",
        label="Hybrid retrieval",
        explain="Dense (semantic) + BM25 (keyword) search in Qdrant, fused with RRF.",
    ),
    "rerank": dict(
        layer="tool",
        method="inferential",
        label="Cross-encoder rerank",
        explain="A cross-encoder reads question and passage together and re-orders candidates.",
    ),
    "grade": dict(
        layer="sensor",
        method="computational",
        label="Relevance gate",
        explain="Drops passages under the relevance threshold, then packs a token budget.",
    ),
    "overview_context": dict(
        layer="guide",
        method="computational",
        label="Overview context",
        explain="Uses each source's study guide instead of raw chunks.",
    ),
    "generate": dict(
        layer="model",
        method="inferential",
        label="Generate answer",
        explain="The LLM writes an answer that must cite passages as [S1], [S2]...",
    ),
    "verify": dict(
        layer="sensor",
        method="inferential",
        label="Verify citations & grounding",
        explain="Deterministic citation check + HHEM groundedness score per sentence.",
    ),
    "guard_output": dict(
        layer="sensor",
        method="inferential",
        label="Output guardrails",
        explain="Safety check on the answer and PII masking before it is shown.",
    ),
    "abstain": dict(
        layer="guide",
        method="computational",
        label="Abstain",
        explain="No supported answer: say so instead of guessing.",
    ),
    "chitchat": dict(layer="model", method="inferential", label="Small talk", explain="Brief reply, no retrieval."),
    "finalize": dict(
        layer="guide", method="computational", label="Finalize", explain="Attach citations and the outcome."
    ),
}

NodeFn = Callable[[RagState, Runtime[HarnessContext]], Awaitable[tuple[dict, dict]]]


def traced(name: str) -> Callable[[NodeFn], Callable]:
    meta = NODE_META[name]

    def deco(fn: NodeFn):
        @wraps(fn)
        async def wrapper(state: RagState, runtime: Runtime[HarnessContext]) -> dict:
            write = get_stream_writer()
            write({"type": "step", "node": name, "status": "start", **meta})
            t0 = time.perf_counter()
            update, details = await fn(state, runtime)
            ms = (time.perf_counter() - t0) * 1000
            RAG_STAGE.labels(stage=name).observe(ms / 1000)
            write({"type": "step", "node": name, "status": "end", "ms": round(ms, 1), "details": details, **meta})
            update["stage_ms"] = {name: round(ms, 1)}
            return update

        return wrapper

    return deco


# ----------------------------------------------------------------------------------------- guides
@traced("guard_input")
async def guard_input(state: RagState, runtime: Runtime[HarnessContext]):
    cfg = runtime.context.config
    if not cfg.input_guards:
        return {}, {"skipped": True}
    q = state["question"]
    if get_settings().safety_on_input:
        inj, safe = await asyncio.gather(check_injection(q), moderate(q))
    else:  # content safety runs on the answer instead (guard_output); see experiment E9b
        inj, safe = await check_injection(q), SafetyVerdict(safe=True, categories=[], raw="output only",
                                                             available=False)
    flags = []
    if inj.flagged:
        flags.append({"guard": "prompt_injection", "stage": "input", "score": inj.score})
    if not safe.safe:
        flags.append({"guard": "content_safety", "stage": "input", "categories": safe.category_names})
    details = {
        "injection": {"score": inj.score, "flagged": inj.flagged, "model": inj.model},
        "safety": {"safe": safe.safe, "categories": safe.category_names, "available": safe.available},
    }
    update: dict[str, Any] = {"guard_flags": flags}
    if flags:
        update.update(outcome="blocked", answer=BLOCKED_TEXT)
    return update, details


GREETING = re.compile(
    r"^\s*(hi+|hello|hey|yo|thanks?( you)?|thank you|good (morning|afternoon|evening)|how are you)\b[\s!.?,]*$", re.I
)
OVERVIEW = re.compile(
    r"(summari[sz]e|overview of|what (is|are)) (this|the|my|these|all( the)?) (notebook|sources|papers|documents)"
    r"|what (sources|papers|documents) (do i have|are (here|in))"
    r"|(which|what) (papers|sources) (should i read|cover)",
    re.I,
)


@traced("route")
async def route(state: RagState, runtime: Runtime[HarnessContext]):
    q = state["question"]
    if GREETING.match(q):
        r = "chitchat"
    elif OVERVIEW.search(q) and runtime.context.source_guides:
        r = "overview"
    else:
        r = "retrieve"
    return {"route": r}, {"route": r}


class _Standalone(BaseModel):
    question: str


async def condense_question(question: str, history: list[dict]) -> tuple[str, bool]:
    """Rewrite a follow-up as a standalone question. Shared by the graph node and the follow-up eval."""
    convo = P.format_history(history)
    out = await structured(
        chat_model(temperature=0, max_tokens=120, streaming=False),
        [SystemMessage(P.CONDENSE_SYSTEM), HumanMessage(f"Conversation:\n{convo}\n\nLatest message: {question}")],
        _Standalone,
    )
    return (out.question.strip() if out else "") or question, out is not None


@traced("condense")
async def condense(state: RagState, runtime: Runtime[HarnessContext]):
    ctx = runtime.context
    q = state["question"]
    if not ctx.history or not ctx.config.condense_history:
        return {"standalone_question": q}, {"skipped": True, "reason": "no conversation history"}
    standalone, ok = await condense_question(q, ctx.history)
    return {"standalone_question": standalone}, {"original": q, "standalone": standalone, "llm_ok": ok}


class _Query(BaseModel):
    query: str


@traced("rewrite")
async def rewrite(state: RagState, runtime: Runtime[HarnessContext]):
    q = state.get("standalone_question") or state["question"]
    tried = state.get("queries_tried", [])
    out = await structured(
        chat_model(temperature=0.3, max_tokens=80, streaming=False),
        [SystemMessage(P.REWRITE_SYSTEM), HumanMessage(f"Question: {q}\nQueries already tried: {tried}")],
        _Query,
    )
    new_q = (out.query.strip() if out else "") or q
    return {"search_query": new_q}, {"from": tried[-1] if tried else q, "to": new_q, "llm_ok": out is not None}


# ----------------------------------------------------------------------------------------- tools
@traced("retrieve")
async def retrieve(state: RagState, runtime: Runtime[HarnessContext]):
    ctx, cfg = runtime.context, runtime.context.config
    query = state.get("search_query") or state.get("standalone_question") or state["question"]
    store = get_store()
    flt = store.scope_filter(ctx.notebook_id, ctx.source_ids, cfg.include_references)
    cands, search_info = await search(query, flt, cfg)
    attempts = state.get("retrieval_attempts", 0) + 1
    details = {
        "query": query,
        "mode": cfg.retrieval_mode,
        **search_info,
        "attempt": attempts,
        "n_candidates": len(cands),
        "n_dense": sum(c.dense_rank is not None for c in cands),
        "n_sparse": sum(c.sparse_rank is not None for c in cands),
        "both": sum(c.dense_rank is not None and c.sparse_rank is not None for c in cands),
        "top": [c.brief() for c in cands[:8]],
    }
    return {"candidates": cands, "retrieval_attempts": attempts, "queries_tried": [query]}, details


@traced("rerank")
async def rerank(state: RagState, runtime: Runtime[HarnessContext]):
    cfg = runtime.context.config
    cands = list(state.get("candidates") or [])
    if not cfg.rerank or not cands:
        return {}, {"skipped": True, "reason": "reranking disabled" if not cfg.rerank else "no candidates"}
    reranker = get_reranker(cfg.rerank_model)
    query = state.get("search_query") or state.get("standalone_question") or state["question"]
    scores = await reranker.score(query, [c.text for c in cands])
    for c, s in zip(cands, scores, strict=True):
        c.rerank_score = s
    before = {c.id: i + 1 for i, c in enumerate(cands)}
    cands.sort(key=lambda c: c.rerank_score or 0.0, reverse=True)
    moves = [{**c.brief(), "rank_before": before[c.id], "rank_after": i + 1} for i, c in enumerate(cands[:8])]
    return {"candidates": cands}, {"model": reranker.model_id, "scored": len(cands), "top": moves}


# ----------------------------------------------------------------------------------------- sensors
@traced("grade")
async def grade(state: RagState, runtime: Runtime[HarnessContext]):
    cfg = runtime.context.config
    cands = state.get("candidates") or []
    reranked = cfg.rerank and any(c.rerank_score is not None for c in cands)
    relevant = [c for c in cands if (c.rerank_score or 0) >= cfg.relevance_threshold] if reranked else list(cands)
    selected, used, trimmed = [], 0, 0
    for c in relevant[: cfg.top_k]:
        tokens = int(c.payload.get("token_count") or len(c.text) / 3.5)
        if selected and used + tokens > cfg.context_token_budget:
            trimmed += 1
            continue
        used += tokens
        selected.append(c)
    passages = [
        {
            "label": f"S{i + 1}",
            "chunk_id": c.id,
            "source_id": c.source_id,
            "title": c.payload.get("title", ""),
            "headings": c.payload.get("headings", []),
            "page_start": c.payload.get("page_start"),
            "page_end": c.payload.get("page_end"),
            "text": c.text,
            "rerank_score": c.rerank_score,
            "rrf_score": c.rrf_score,
        }
        for i, c in enumerate(selected)
    ]
    details = {
        "threshold": cfg.relevance_threshold if reranked else None,
        "candidates": len(cands),
        "above_threshold": len(relevant),
        "selected": len(passages),
        "trimmed_by_budget": trimmed,
        "context_tokens": used,
        "budget": cfg.context_token_budget,
        "decision": "generate" if passages else "no relevant passages",
    }
    return {"passages": passages}, details


@traced("overview_context")
async def overview_context(state: RagState, runtime: Runtime[HarnessContext]):
    ctx = runtime.context
    passages = [
        {
            "label": f"S{i + 1}",
            "chunk_id": f"guide:{sid}",
            "source_id": sid,
            "title": ctx.source_titles.get(sid, ""),
            "headings": ["Source guide"],
            "page_start": None,
            "page_end": None,
            "text": text,
            "rerank_score": None,
        }
        for i, (sid, text) in enumerate(ctx.source_guides.items())
        if ctx.source_ids is None or sid in ctx.source_ids
    ]
    return {"passages": passages, "standalone_question": state["question"]}, {"sources": len(passages)}


# ----------------------------------------------------------------------------------------- model
@traced("generate")
async def generate(state: RagState, runtime: Runtime[HarnessContext]):
    passages = state.get("passages") or []
    attempt = state.get("generation_attempts", 0) + 1
    write = get_stream_writer()
    write({"type": "answer_reset", "attempt": attempt})
    if runtime.context.config.closed_book:
        msgs = [SystemMessage(P.CLOSED_BOOK_SYSTEM), HumanMessage(state["question"])]
    else:
        msgs = [
            SystemMessage(P.ANSWER_SYSTEM),
            HumanMessage(
                P.ANSWER_USER.format(
                    sources=P.format_sources(passages), question=state.get("standalone_question") or state["question"]
                )
            ),
        ]
    if state.get("regen_feedback") and state.get("draft"):
        msgs += [AIMessage(state["draft"]), HumanMessage(state["regen_feedback"])]
    llm = chat_model()
    t0 = time.perf_counter()
    ttft, text, usage = None, "", {}
    async for chunk in llm.astream(msgs):
        if chunk.content:
            if ttft is None:
                ttft = (time.perf_counter() - t0) * 1000
            text += str(chunk.content)
        if getattr(chunk, "usage_metadata", None):
            usage = dict(chunk.usage_metadata)
    update: dict[str, Any] = {"draft": text.strip(), "generation_attempts": attempt}
    if state.get("ttft_ms") is None and ttft is not None:
        update["ttft_ms"] = round(ttft, 1)
    return update, {"attempt": attempt, "ttft_ms": round(ttft or 0, 1), "usage": usage, "passages": len(passages)}


@traced("chitchat")
async def chitchat(state: RagState, runtime: Runtime[HarnessContext]):
    llm = chat_model(max_tokens=80)
    text = ""
    async for chunk in llm.astream([SystemMessage(P.CHITCHAT_SYSTEM), HumanMessage(state["question"])]):
        text += str(chunk.content or "")
    return {"answer": text.strip(), "outcome": "answered"}, {}


@traced("verify")
async def verify(state: RagState, runtime: Runtime[HarnessContext]):
    cfg = runtime.context.config
    draft = state.get("draft", "")
    passages = state.get("passages") or []
    attempt = state.get("generation_attempts", 1)
    valid = {p["label"] for p in passages}
    details: dict[str, Any] = {"attempt": attempt}
    if P.ABSTAIN_TEXT.lower()[:40] in draft.lower():
        details["decision"] = "model abstained"
        return {"answer": draft, "outcome": "abstained", "grounding": None}, details

    cit_report = None
    if cfg.citation_check:
        rep = check_citations(draft, valid)
        draft = strip_invalid(draft, rep.invalid_ids)
        cit_report = {"coverage": round(rep.coverage, 3), "invalid_ids": rep.invalid_ids, "cited": rep.cited_ids}
        details["citations"] = cit_report

    grounding = None
    if cfg.grounding_check:
        rep_g = await check_grounding(draft, {p["label"]: p["text"] for p in passages})
        grounding = {
            "score_min": round(rep_g.score_min, 3),
            "score_mean": round(rep_g.score_mean, 3),
            "sentences": rep_g.sentences,
            "available": rep_g.available,
        }
        details["grounding"] = grounding
        thr = cfg_threshold()
        if rep_g.available and rep_g.score_min < thr:
            if attempt < cfg.max_generation_attempts:
                details["decision"] = "regenerate"
                feedback = P.REGENERATE_FEEDBACK.format(
                    unsupported="\n".join(f"- {s}" for s in rep_g.unsupported[:5]), abstain=P.ABSTAIN_TEXT
                )
                return {
                    "draft": draft,
                    "regen_feedback": feedback,
                    "grounding": grounding,
                    "citation_report": cit_report,
                    "outcome": "regenerate",
                }, details
            if all(not s.get("supported", True) for s in rep_g.sentences):
                details["decision"] = "abstain (no sentence supported)"
                return {
                    "draft": draft,
                    "grounding": grounding,
                    "citation_report": cit_report,
                    "outcome": "unsupported",
                }, details
            details["decision"] = "accept with flagged sentences"
            return {
                "answer": draft,
                "grounding": grounding,
                "citation_report": cit_report,
                "outcome": "answered_flagged",
            }, details
    # Only claim "answered" (grounded) when a sensor actually checked the answer. An unchecked answer
    # is labelled as such, so a preset that skips verification can never look verified.
    if cfg.closed_book:
        details["decision"] = "accept (closed book: no sources, nothing to verify against)"
        return {"answer": draft, "outcome": "closed_book"}, details
    if not cfg.citation_check and not cfg.grounding_check:
        details["decision"] = "accept unverified (checks disabled by preset)"
        return {"answer": draft, "citation_report": cit_report, "outcome": "unverified"}, details
    details["decision"] = "accept"
    return {"answer": draft, "grounding": grounding, "citation_report": cit_report, "outcome": "answered"}, details


def cfg_threshold() -> float:
    from groundwork.config import get_settings

    return get_settings().grounding_threshold


@traced("guard_output")
async def guard_output(state: RagState, runtime: Runtime[HarnessContext]):
    cfg = runtime.context.config
    if not cfg.output_guards:
        return {}, {"skipped": True}
    answer = state.get("answer", "")
    safe, pii = await asyncio.gather(moderate(state["question"], answer), redact(answer))
    flags, update = [], {}
    if not safe.safe:
        flags.append({"guard": "content_safety", "stage": "output", "categories": safe.category_names})
        update.update(answer=BLOCKED_TEXT, outcome="blocked")
    elif pii.count:
        flags.append({"guard": "pii", "stage": "output", "entities": [f["type"] for f in pii.found]})
        update["answer"] = pii.text
    update["guard_flags"] = flags
    return update, {
        "safety": {"safe": safe.safe, "categories": safe.category_names, "available": safe.available},
        "pii_masked": pii.count,
    }


@traced("abstain")
async def abstain(state: RagState, runtime: Runtime[HarnessContext]):
    cands = state.get("candidates") or []
    near = []
    for c in cands[:3]:
        t, p = c.payload.get("title", ""), c.payload.get("page_start")
        if t and (t, p) not in near:
            near.append((t, p))
    answer = P.ABSTAIN_TEXT
    if near:
        answer += (
            " The closest passages I found were in "
            + "; ".join(f"*{t}*" + (f" (p. {p})" if p else "") for t, p in near)
            + ", but they don't answer the question."
        )
    return {"answer": answer, "outcome": "abstained", "passages": []}, {"nearest": near}


@traced("finalize")
async def finalize(state: RagState, runtime: Runtime[HarnessContext]):
    answer = state.get("answer", "")
    passages = state.get("passages") or []
    cited = set(ids_in(answer))
    citations = [
        {
            "label": p["label"],
            "cited": p["label"] in cited,
            "chunk_id": p["chunk_id"],
            "source_id": p["source_id"],
            "title": p["title"],
            "headings": p["headings"],
            "page_start": p["page_start"],
            "page_end": p["page_end"],
            "text": p["text"],
            "rerank_score": p.get("rerank_score"),
        }
        for p in passages
    ]
    outcome = state.get("outcome") or "answered"
    if outcome in ("regenerate",):
        outcome = "answered"
    return {"citations": citations, "outcome": outcome}, {"outcome": outcome, "cited": sorted(cited)}
