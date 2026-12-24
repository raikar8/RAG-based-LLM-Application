"""Qdrant vector store: hybrid (dense + BM25) search with source-level lifecycle control.

Key design decisions (each is a lesson in the Harness Lab):

1. **Alias -> versioned physical collection.** The app always talks to the alias ``gw_chunks``. The
   physical collection is named after the embedding model + dimension. Changing the embedder means
   building a new collection and atomically re-pointing the alias (blue/green re-index), never
   mixing vectors from two models in one space.

2. **Every chunk carries ``notebook_id, source_id, version, active``.** Retrieval always filters on
   ``notebook_id`` + the user's selected ``source_id``s + ``active=true``. New chunks are written with
   ``active=false`` and flipped only once the whole source is indexed, so a half-ingested source can
   never answer a question. Replacing a source = index v2 inactive, flip v2 active, delete v1.

3. **Fusion is done in the client with Reciprocal Rank Fusion (RRF).** Dense and sparse searches run
   concurrently; RRF combines *ranks*, not raw scores (cosine similarity and BM25 live on different
   scales). Doing it client-side keeps every intermediate rank visible for the UI's harness inspector.
   Qdrant can also fuse server-side (``query_points(prefetch=[...], query=RrfQuery(...))``), which is
   preferable when candidate lists are large; results are identical.
"""

from __future__ import annotations

import asyncio
import re
import uuid
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Literal

from qdrant_client import AsyncQdrantClient, models

from groundwork.config import get_settings
from groundwork.logging import get_logger
from groundwork.retrieval.embeddings import SparseVec

log = get_logger(__name__)
NAMESPACE = uuid.UUID("6f1c1f9e-6a8b-4c47-9a39-3f4a2f0c9b11")
RetrievalMode = Literal["hybrid", "dense", "sparse"]


@dataclass
class ChunkRecord:
    notebook_id: str
    source_id: str
    version: int
    chunk_index: int
    text: str  # what the LLM reads
    embed_text: str  # what gets embedded (text + heading breadcrumb = contextual chunk header)
    title: str
    headings: list[str]
    page_start: int | None
    page_end: int | None
    section_kind: str = "body"  # body | table | references
    token_count: int = 0

    @property
    def point_id(self) -> str:
        return str(uuid.uuid5(NAMESPACE, f"{self.source_id}:{self.version}:{self.chunk_index}"))


@dataclass
class Candidate:
    id: str
    text: str
    payload: dict[str, Any]
    dense_score: float | None = None
    dense_rank: int | None = None
    sparse_score: float | None = None
    sparse_rank: int | None = None
    rrf_score: float = 0.0
    rerank_score: float | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def source_id(self) -> str:
        return self.payload.get("source_id", "")

    def brief(self) -> dict[str, Any]:
        """Compact, JSON-safe view used by the trace / harness inspector."""
        p = self.payload
        return {
            "id": self.id,
            "source_id": p.get("source_id"),
            "title": p.get("title"),
            "headings": p.get("headings", []),
            "page_start": p.get("page_start"),
            "page_end": p.get("page_end"),
            "preview": self.text[:280],
            "dense_rank": self.dense_rank,
            "dense_score": _r(self.dense_score),
            "sparse_rank": self.sparse_rank,
            "sparse_score": _r(self.sparse_score),
            "rrf_score": _r(self.rrf_score, 5),
            "rerank_score": _r(self.rerank_score),
        }


def _r(x: float | None, n: int = 4) -> float | None:
    return None if x is None else round(float(x), n)


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")


class VectorStore:
    def __init__(self) -> None:
        s = get_settings()
        self.alias = s.qdrant_collection
        if s.qdrant_url:
            self.client = AsyncQdrantClient(url=s.qdrant_url, api_key=s.qdrant_api_key or None)
            self.local = False
        else:
            # Embedded mode: great for a laptop, but only ONE process may open the directory.
            self.client = AsyncQdrantClient(path=str(s.data_dir / "qdrant"))
            self.local = True
        self._lock = asyncio.Lock()
        self._ready_for: str | None = None

    def physical_name(self, embed_model: str, dim: int) -> str:
        return f"{self.alias}__{_slug(embed_model)}__d{dim}"

    async def ensure_collection(self, embed_model: str, dim: int) -> str:
        name = self.physical_name(embed_model, dim)
        if self._ready_for == name:
            return name
        async with self._lock:
            existing = {c.name for c in (await self.client.get_collections()).collections}
            if name not in existing:
                log.info("qdrant.create_collection", name=name, dim=dim)
                await self.client.create_collection(
                    name,
                    vectors_config={"dense": models.VectorParams(size=dim, distance=models.Distance.COSINE)},
                    sparse_vectors_config={"bm25": models.SparseVectorParams(modifier=models.Modifier.IDF)},
                )
                if not self.local:  # payload indexes make filtered search fast on a real server
                    for key, schema in [
                        ("notebook_id", models.PayloadSchemaType.KEYWORD),
                        ("source_id", models.PayloadSchemaType.KEYWORD),
                        ("active", models.PayloadSchemaType.BOOL),
                        ("version", models.PayloadSchemaType.INTEGER),
                        ("section_kind", models.PayloadSchemaType.KEYWORD),
                    ]:
                        await self.client.create_payload_index(name, key, field_schema=schema)
            await self._point_alias(name)
            self._ready_for = name
        return name

    async def _point_alias(self, name: str) -> None:
        try:
            aliases = (await self.client.get_aliases()).aliases
            current = next((a.collection_name for a in aliases if a.alias_name == self.alias), None)
            if current == name:
                return
            ops: list[Any] = []
            if current:
                ops.append(models.DeleteAliasOperation(delete_alias=models.DeleteAlias(alias_name=self.alias)))
            ops.append(
                models.CreateAliasOperation(
                    create_alias=models.CreateAlias(collection_name=name, alias_name=self.alias)
                )
            )
            await self.client.update_collection_aliases(change_aliases_operations=ops)
            log.info("qdrant.alias", alias=self.alias, collection=name, previous=current)
        except Exception as e:  # local mode on some client versions has no alias support
            log.warning("qdrant.alias_unsupported", error=str(e))
            self.alias_target = name

    @property
    def target(self) -> str:
        return getattr(self, "alias_target", None) or self.alias

    # ------------------------------------------------------------------ writes
    async def upsert(self, chunks: list[ChunkRecord], dense: list[list[float]], sparse: list[SparseVec]) -> None:
        points = [
            models.PointStruct(
                id=c.point_id,
                vector={"dense": d, "bm25": models.SparseVector(indices=sp.indices, values=sp.values)},
                payload={
                    "notebook_id": c.notebook_id,
                    "source_id": c.source_id,
                    "version": c.version,
                    "active": False,  # flipped by activate_version once the whole source is in
                    "chunk_index": c.chunk_index,
                    "text": c.text,
                    "title": c.title,
                    "headings": c.headings,
                    "page_start": c.page_start,
                    "page_end": c.page_end,
                    "section_kind": c.section_kind,
                    "token_count": c.token_count,
                },
            )
            for c, d, sp in zip(chunks, dense, sparse, strict=True)
        ]
        for i in range(0, len(points), 64):
            await self.client.upsert(self.target, points=points[i : i + 64], wait=True)

    @staticmethod
    def _f(**conds: Any) -> models.Filter:
        must = []
        for k, v in conds.items():
            if isinstance(v, list):
                must.append(models.FieldCondition(key=k, match=models.MatchAny(any=v)))
            else:
                must.append(models.FieldCondition(key=k, match=models.MatchValue(value=v)))
        return models.Filter(must=must)

    async def activate_version(self, source_id: str, version: int) -> None:
        """Atomically (per source) make ``version`` searchable and drop every other version."""
        await self.client.set_payload(
            self.target,
            payload={"active": True},
            points=models.FilterSelector(filter=self._f(source_id=source_id, version=version)),
            wait=True,
        )
        stale = models.Filter(
            must=[models.FieldCondition(key="source_id", match=models.MatchValue(value=source_id))],
            must_not=[models.FieldCondition(key="version", match=models.MatchValue(value=version))],
        )
        await self.client.delete(self.target, points_selector=models.FilterSelector(filter=stale), wait=True)

    async def delete_source(self, source_id: str, version: int | None = None) -> None:
        conds: dict[str, Any] = {"source_id": source_id}
        if version is not None:
            conds["version"] = version
        await self.client.delete(
            self.target, points_selector=models.FilterSelector(filter=self._f(**conds)), wait=True
        )

    async def delete_notebook(self, notebook_id: str) -> None:
        await self.client.delete(
            self.target, points_selector=models.FilterSelector(filter=self._f(notebook_id=notebook_id)), wait=True
        )

    # ------------------------------------------------------------------ reads
    def scope_filter(self, notebook_id: str, source_ids: list[str] | None, include_references: bool) -> models.Filter:
        must: list[Any] = [
            models.FieldCondition(key="notebook_id", match=models.MatchValue(value=notebook_id)),
            models.FieldCondition(key="active", match=models.MatchValue(value=True)),
        ]
        if source_ids is not None:
            must.append(models.FieldCondition(key="source_id", match=models.MatchAny(any=source_ids or ["__none__"])))
        must_not = []
        if not include_references:
            # Bibliography chunks are dense with titles/names and pollute keyword search.
            must_not.append(models.FieldCondition(key="section_kind", match=models.MatchValue(value="references")))
        return models.Filter(must=must, must_not=must_not)

    async def hybrid_search(
        self,
        dense_query: list[float] | None,
        sparse_query: SparseVec | None,
        flt: models.Filter,
        *,
        mode: RetrievalMode = "hybrid",
        limit: int = 30,
        rrf_k: int = 60,
    ) -> list[Candidate]:
        async def run_dense():
            if mode == "sparse" or dense_query is None:
                return []
            r = await self.client.query_points(
                self.target, query=dense_query, using="dense", query_filter=flt, limit=limit, with_payload=True
            )
            return r.points

        async def run_sparse():
            if mode == "dense" or sparse_query is None or not sparse_query.indices:
                return []
            r = await self.client.query_points(
                self.target,
                query=models.SparseVector(indices=sparse_query.indices, values=sparse_query.values),
                using="bm25",
                query_filter=flt,
                limit=limit,
                with_payload=True,
            )
            return r.points

        dense_pts, sparse_pts = await asyncio.gather(run_dense(), run_sparse())
        by_id: dict[str, Candidate] = {}
        for rank, p in enumerate(dense_pts, start=1):
            c = by_id.setdefault(str(p.id), Candidate(id=str(p.id), text=p.payload["text"], payload=p.payload))
            c.dense_score, c.dense_rank = p.score, rank
            c.rrf_score += 1.0 / (rrf_k + rank)
        for rank, p in enumerate(sparse_pts, start=1):
            c = by_id.setdefault(str(p.id), Candidate(id=str(p.id), text=p.payload["text"], payload=p.payload))
            c.sparse_score, c.sparse_rank = p.score, rank
            c.rrf_score += 1.0 / (rrf_k + rank)
        return sorted(by_id.values(), key=lambda c: c.rrf_score, reverse=True)[:limit]

    async def source_chunks(self, source_id: str, limit: int = 2000) -> list[dict[str, Any]]:
        """All active chunks of a source in reading order (for the source viewer and guide generation)."""
        out: list[dict[str, Any]] = []
        offset = None
        while True:
            pts, offset = await self.client.scroll(
                self.target,
                scroll_filter=self._f(source_id=source_id, active=True),
                limit=256,
                offset=offset,
                with_payload=True,
            )
            out.extend({"id": str(p.id), **p.payload} for p in pts)
            if offset is None or len(out) >= limit:
                break
        return sorted(out, key=lambda c: c["chunk_index"])

    async def count(self, **conds: Any) -> int:
        return (await self.client.count(self.target, count_filter=self._f(**conds), exact=True)).count


@lru_cache
def get_store() -> VectorStore:
    return VectorStore()
