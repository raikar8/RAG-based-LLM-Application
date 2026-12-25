"""Harness Lab endpoints: run one harness layer in isolation and show its internals."""

from __future__ import annotations

import asyncio
import time
from functools import lru_cache

from fastapi import APIRouter, HTTPException

from groundwork.api.schemas import ChunkingLabIn, EmbedLabIn, GroundingLabIn, GuardLabIn, RetrievalLabIn, TokenizeLabIn
from groundwork.config import get_settings
from groundwork.db import Source, session
from groundwork.guardrails.grounding import check_grounding
from groundwork.guardrails.injection import check_injection
from groundwork.guardrails.pii import redact
from groundwork.guardrails.safety import moderate
from groundwork.harness.config import PRESETS, HarnessConfig
from groundwork.harness.graph import NODE_ORDER, mermaid
from groundwork.harness.nodes import NODE_META
from groundwork.retrieval.embeddings import dense_embedder, sparse_embedder
from groundwork.retrieval.rerank import get_reranker
from groundwork.retrieval.store import get_store

router = APIRouter(prefix="/api/lab", tags=["lab"])


def _ms(t0: float) -> float:
    return round((time.perf_counter() - t0) * 1000, 1)


@router.get("/graph")
async def graph():
    return {
        "mermaid": mermaid(),
        "nodes": [{"id": n, **NODE_META[n]} for n in NODE_ORDER],
        "presets": PRESETS,
        "defaults": HarnessConfig().model_dump(),
        "schema": HarnessConfig.model_json_schema(),
    }


@router.post("/{notebook_id}/retrieval")
async def retrieval(notebook_id: str, body: RetrievalLabIn):
    """Dense list, BM25 list, their RRF fusion, and the cross-encoder re-ordering, side by side."""
    store = get_store()
    flt = store.scope_filter(notebook_id, body.source_ids, body.include_references)
    t0 = time.perf_counter()
    dq, sq = await asyncio.gather(dense_embedder().embed_query(body.query), sparse_embedder().embed_query(body.query))
    t_embed = _ms(t0)
    t0 = time.perf_counter()
    dense, sparse, fused = await asyncio.gather(
        store.hybrid_search(dq, None, flt, mode="dense", limit=body.candidates, rrf_k=body.rrf_k),
        store.hybrid_search(None, sq, flt, mode="sparse", limit=body.candidates, rrf_k=body.rrf_k),
        store.hybrid_search(dq, sq, flt, mode="hybrid", limit=body.candidates, rrf_k=body.rrf_k),
    )
    t_search = _ms(t0)
    t0 = time.perf_counter()
    reranker = get_reranker(body.rerank_model)
    scores = await reranker.score(body.query, [c.text for c in fused])
    for c, s in zip(fused, scores, strict=True):
        c.rerank_score = s
    reranked = sorted(fused, key=lambda c: c.rerank_score or 0, reverse=True)
    t_rerank = _ms(t0)
    return {
        "query": body.query,
        "query_terms": len(sq.indices),
        "timings_ms": {"embed": t_embed, "search": t_search, "rerank": t_rerank},
        "reranker": reranker.model_id,
        "dense": [c.brief() for c in dense],
        "sparse": [c.brief() for c in sparse],
        "fused": [c.brief() for c in fused],
        "reranked": [c.brief() for c in reranked],
    }


@router.post("/guard")
async def guard(body: GuardLabIn):
    t0 = time.perf_counter()
    inj, safe, pii = await asyncio.gather(check_injection(body.text), moderate(body.text), redact(body.text))
    return {
        "injection": {"flagged": inj.flagged, "score": inj.score, "model": inj.model,
                      "threshold": get_settings().injection_threshold},
        "safety": {"safe": safe.safe, "categories": safe.category_names, "raw": safe.raw,
                   "available": safe.available, "model": get_settings().safety_model},
        "pii": {"redacted": pii.text, "found": pii.found},
        "ms": _ms(t0),
    }


@router.post("/grounding")
async def grounding(body: GroundingLabIn):
    t0 = time.perf_counter()
    rep = await check_grounding(body.answer, {"S1": body.evidence})
    return {"score_min": rep.score_min, "score_mean": rep.score_mean, "sentences": rep.sentences,
            "threshold": get_settings().grounding_threshold, "model": get_settings().grounding_model,
            "available": rep.available, "ms": _ms(t0)}


@lru_cache
def _tokenizer():
    from transformers import AutoTokenizer

    return AutoTokenizer.from_pretrained(get_settings().chunk_tokenizer)


@router.post("/tokenize")
async def tokenize(body: TokenizeLabIn):
    """The real tokenizer's view of a text: subword pieces and their vocabulary ids."""
    t0 = time.perf_counter()
    tok = _tokenizer()
    ids = await asyncio.to_thread(lambda: tok.encode(body.text, add_special_tokens=False))
    pieces = [tok.decode([i]) for i in ids]
    return {"tokenizer": get_settings().chunk_tokenizer, "vocab_size": len(tok), "ids": ids, "pieces": pieces,
            "chars": len(body.text), "words": len(body.text.split()), "ms": _ms(t0)}


@router.post("/embed")
async def embed(body: EmbedLabIn):
    """Raw dense vectors from the app's embedder, for the embeddings widget (similarity, truncation, quantization)."""
    t0 = time.perf_counter()
    try:
        vecs = await dense_embedder().embed_documents(body.texts)
    except Exception as e:  # embedder server down: tell the UI instead of a bare 500
        raise HTTPException(503, f"embedder unavailable: {e}") from e
    return {"model": get_settings().embed_model, "dim": len(vecs[0]) if vecs else 0,
            "vectors": [[round(x, 5) for x in v] for v in vecs], "ms": _ms(t0)}


@router.post("/chunking")
async def chunking(body: ChunkingLabIn):
    """Structure-aware chunks (what we index) vs naive fixed-size token windows over the same text."""
    async with session() as db:
        src = await db.get(Source, body.source_id)
        if src is None:
            raise HTTPException(404, "source not found")
    md_path = get_settings().parsed_dir / body.source_id / f"v{src.active_version or src.version}.md"
    if not md_path.exists():
        raise HTTPException(409, "source not parsed yet")
    text = md_path.read_text(encoding="utf-8")
    structured = await get_store().source_chunks(body.source_id)

    def naive() -> list[dict]:
        tok = _tokenizer()
        ids = tok.encode(text, add_special_tokens=False)
        step = max(1, body.chunk_tokens - body.overlap_tokens)
        out = []
        for i in range(0, len(ids), step):
            piece = ids[i : i + body.chunk_tokens]
            out.append({"index": len(out), "tokens": len(piece), "text": tok.decode(piece)})
            if i + body.chunk_tokens >= len(ids):
                break
        return out

    fixed = await asyncio.to_thread(naive)

    def stats(sizes: list[int]) -> dict:
        if not sizes:
            return {"count": 0}
        s = sorted(sizes)
        return {"count": len(s), "min": s[0], "median": s[len(s) // 2], "max": s[-1],
                "total": sum(s)}

    return {
        "structured": {
            "stats": stats([int(c.get("token_count") or 0) for c in structured]),
            "chunks": [{"index": c["chunk_index"], "tokens": c.get("token_count"), "headings": c.get("headings"),
                        "page": c.get("page_start"), "kind": c.get("section_kind"), "text": c["text"]}
                       for c in structured[:40]],
        },
        "fixed": {"stats": stats([c["tokens"] for c in fixed]), "chunks": fixed[:40],
                  "chunk_tokens": body.chunk_tokens, "overlap_tokens": body.overlap_tokens},
    }
