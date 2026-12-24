"""Dense + sparse embedders.

* Dense: semantic similarity. Served by an OpenAI-compatible ``/v1/embeddings`` endpoint (Ollama in
  dev; Hugging Face TEI or vLLM in production) or in-process via fastembed (ONNX).
* Sparse: BM25 term weights via fastembed's ``Qdrant/bm25``. Only term frequencies are computed here;
  the IDF part is computed *inside Qdrant at query time* (``Modifier.IDF``). That is what makes
  adding a new source cheap: corpus statistics update automatically, so no existing chunk needs to be
  re-encoded when the corpus grows.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from functools import lru_cache

import httpx

from groundwork.config import get_settings


@dataclass
class SparseVec:
    indices: list[int]
    values: list[float]


class DenseEmbedder:
    def __init__(self) -> None:
        self.s = get_settings()
        self._fastembed = None
        self._dim: int | None = None
        if self.s.embed_backend == "fastembed":
            from fastembed import TextEmbedding

            self._fastembed = TextEmbedding(self.s.embed_model)

    @property
    def model_id(self) -> str:
        return self.s.embed_model

    async def _embed_remote(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        async with httpx.AsyncClient(timeout=120) as client:
            for i in range(0, len(texts), self.s.embed_batch_size):
                batch = texts[i : i + self.s.embed_batch_size]
                r = await client.post(
                    f"{self.s.embed_base_url.rstrip('/')}/embeddings",
                    json={"model": self.s.embed_model, "input": batch},
                    headers={"Authorization": f"Bearer {self.s.embed_api_key}"},
                )
                r.raise_for_status()
                data = sorted(r.json()["data"], key=lambda d: d["index"])
                out.extend(d["embedding"] for d in data)
        return out

    async def embed_documents(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        if self._fastembed is not None:
            vecs = await asyncio.to_thread(lambda: [v.tolist() for v in self._fastembed.embed(texts)])
        else:
            vecs = await self._embed_remote(texts)
        self._dim = len(vecs[0])
        return vecs

    async def embed_query(self, query: str) -> list[float]:
        return (await self.embed_documents([self.s.embed_query_instruction + query]))[0]

    async def dim(self) -> int:
        if self._dim is None:
            await self.embed_documents(["dimension probe"])
        assert self._dim is not None
        return self._dim


class SparseEmbedder:
    def __init__(self) -> None:
        from fastembed import SparseTextEmbedding

        self.model = SparseTextEmbedding(get_settings().sparse_model)

    def _conv(self, emb) -> SparseVec:
        return SparseVec(indices=emb.indices.tolist(), values=emb.values.tolist())

    async def embed_documents(self, texts: list[str]) -> list[SparseVec]:
        return await asyncio.to_thread(lambda: [self._conv(e) for e in self.model.embed(texts)])

    async def embed_query(self, query: str) -> SparseVec:
        return await asyncio.to_thread(lambda: self._conv(next(iter(self.model.query_embed(query)))))


@lru_cache
def dense_embedder() -> DenseEmbedder:
    return DenseEmbedder()


@lru_cache
def sparse_embedder() -> SparseEmbedder:
    return SparseEmbedder()
