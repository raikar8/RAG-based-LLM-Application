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
import time
from functools import lru_cache

import httpx

from groundwork.config import get_settings
from groundwork.logging import get_logger

log = get_logger(__name__)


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

            try:
                self._ce = TextCrossEncoder(self.model_id)
            except Exception as e:
                # Seen once in Docker: a transient read error on the model file in a bind-mounted cache
                # (INVALID_PROTOBUF) that did not reproduce. Retry once instead of failing a user's question.
                log.warning("reranker.load_retry", model=self.model_id, error=str(e)[:200])
                time.sleep(1.0)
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


def get_reranker(model: str | None = None) -> Reranker:
    # Resolve the default first, so get_reranker() (startup warmup) and get_reranker("<default id>")
    # (a request) share one cached instance instead of loading the model twice.
    return _reranker(model or get_settings().rerank_model)


@lru_cache(maxsize=4)
def _reranker(model: str) -> Reranker:
    return Reranker(model=model)
