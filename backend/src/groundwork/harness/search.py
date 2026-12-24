"""First-stage search with optional LLM query expansion. Shared by the harness and the offline evals.

Three strategies (``HarnessConfig.query_expansion``):

* ``none``: embed the question as-is (dense and/or BM25), fuse with RRF in the store.
* ``hyde``: HyDE (Gao et al., 2022, arXiv 2212.10496). The LLM writes a short *hypothetical* passage
  that would answer the question; its embedding replaces the question's for dense search (a passage
  looks more like the indexed passages than a question does). BM25 still uses the original words, so
  a hallucinated detail in the fake passage can't add false keywords.
* ``multi_query``: the LLM writes alternative phrasings; each is searched and the ranked lists are
  fused with Reciprocal Rank Fusion (the "RAG-Fusion" pattern). Costs one LLM call plus N searches.

Both expansions cost an extra LLM call before retrieval, which is the main latency trade-off.
"""

from __future__ import annotations

import asyncio
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel

from groundwork.harness import prompts as P
from groundwork.harness.config import HarnessConfig
from groundwork.llm import chat_model, structured
from groundwork.retrieval.embeddings import dense_embedder, sparse_embedder
from groundwork.retrieval.store import Candidate, get_store


class _Queries(BaseModel):
    queries: list[str]


async def _one(query: str, flt: Any, cfg: HarnessConfig, dense_text: str | None = None) -> list[Candidate]:
    mode = cfg.retrieval_mode
    want_dense, want_sparse = mode in ("hybrid", "dense"), mode in ("hybrid", "sparse")
    dense_q, sparse_q = await asyncio.gather(
        dense_embedder().embed_query(dense_text or query) if want_dense else asyncio.sleep(0, None),
        sparse_embedder().embed_query(query) if want_sparse else asyncio.sleep(0, None),
    )
    return await get_store().hybrid_search(dense_q, sparse_q, flt, mode=mode, limit=cfg.candidates, rrf_k=cfg.rrf_k)


def rrf_fuse(lists: list[list[Candidate]], k: int, limit: int) -> list[Candidate]:
    """Reciprocal Rank Fusion across ranked lists: score(d) = sum over lists of 1 / (k + rank)."""
    scores: dict[str, float] = {}
    keep: dict[str, Candidate] = {}
    for lst in lists:
        for rank, c in enumerate(lst, start=1):
            scores[c.id] = scores.get(c.id, 0.0) + 1.0 / (k + rank)
            keep.setdefault(c.id, c)
    fused = sorted(keep.values(), key=lambda c: scores[c.id], reverse=True)[:limit]
    for c in fused:
        c.rrf_score = round(scores[c.id], 6)
    return fused


async def search(query: str, flt: Any, cfg: HarnessConfig) -> tuple[list[Candidate], dict[str, Any]]:
    info: dict[str, Any] = {"expansion": cfg.query_expansion}
    if cfg.query_expansion == "hyde" and cfg.retrieval_mode != "sparse":
        msg = await chat_model(temperature=0, max_tokens=160, streaming=False).ainvoke(
            [SystemMessage(P.HYDE_SYSTEM), HumanMessage(query)]
        )
        hypo = str(msg.content).strip()
        info["hypothetical_passage"] = hypo
        return await _one(query, flt, cfg, dense_text=hypo or query), info
    if cfg.query_expansion == "multi_query":
        out = await structured(
            chat_model(temperature=0.3, max_tokens=160, streaming=False),
            [SystemMessage(P.MULTI_QUERY_SYSTEM), HumanMessage(query)],
            _Queries,
        )
        alts = [q.strip() for q in (out.queries if out else []) if q.strip() and q.strip() != query][:3]
        info["queries"] = [query, *alts]
        lists = await asyncio.gather(*(_one(q, flt, cfg) for q in info["queries"]))
        return rrf_fuse(list(lists), cfg.rrf_k, cfg.candidates), info
    return await _one(query, flt, cfg), info
