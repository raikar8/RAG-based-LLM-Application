"""Cross-encoder reranking.

A bi-encoder (the dense embedder) encodes query and passage *separately*, which is fast enough to
search millions of chunks but loses fine-grained interaction. A cross-encoder reads the query and the
passage *together* and outputs one relevance score: too slow for the whole corpus, ideal for re-ordering
the top ~30 candidates. Anthropic's contextual-retrieval study measured reranking taking top-20
retrieval failures from 2.9% to 1.9% on top of hybrid search.

Scores are passed through a sigmoid so they sit in [0, 1]; the harness uses them as a deterministic
relevance "sensor" (see harness/nodes.py: grade).
"""

from __future__ import annotations

import asyncio
import math
from functools import lru_cache

import httpx

from groundwork.config import get_settings


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


class Reranker:
    def __init__(self, model: str | None = None, backend: str | None = None) -> None:
        s = get_settings()
        self.backend = backend or s.rerank_backend
        self.model_id = model or s.rerank_model
        self._ce = None
        if self.backend == "fastembed":
            from fastembed.rerank.cross_encoder import TextCrossEncoder

            self._ce = TextCrossEncoder(self.model_id)

    async def score(self, query: str, docs: list[str]) -> list[float]:
        if not docs:
            return []
        if self.backend == "none":
            return [0.0] * len(docs)
        if self.backend == "tei":
            s = get_settings()
            async with httpx.AsyncClient(timeout=60) as client:
                r = await client.post(
                    f"{s.rerank_url.rstrip('/')}/rerank",
                    json={"query": query, "texts": docs, "raw_scores": True, "truncate": True},
                )
                r.raise_for_status()
                by_index = {d["index"]: d["score"] for d in r.json()}
                return [_sigmoid(by_index[i]) for i in range(len(docs))]
        assert self._ce is not None
        raw = await asyncio.to_thread(lambda: list(self._ce.rerank(query, docs, batch_size=16)))
        return [_sigmoid(float(x)) for x in raw]


@lru_cache(maxsize=4)
def get_reranker(model: str | None = None) -> Reranker:
    return Reranker(model=model)
