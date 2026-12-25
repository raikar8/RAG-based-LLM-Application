"""API request/response models."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, field_validator

from groundwork.db import PIPELINE_STAGES, Conversation, Message, Notebook, Source
from groundwork.harness.config import HarnessConfig


class NotebookIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    emoji: str = "📓"


class NotebookPatch(BaseModel):
    name: str | None = None
    description: str | None = None
    emoji: str | None = None


class SourceOut(BaseModel):
    id: str
    notebook_id: str
    title: str
    kind: str
    filename: str
    version: int
    active_version: int
    status: str
    progress: float
    error: str
    page_count: int
    chunk_count: int
    quarantined: list[dict]
    pii_redactions: int
    guide: dict | None
    meta: dict
    stages: list[str]
    searchable: bool
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, s: Source) -> SourceOut:
        return cls(
            id=s.id, notebook_id=s.notebook_id, title=s.title, kind=s.kind, filename=s.filename,
            version=s.version, active_version=s.active_version, status=s.status, progress=s.progress,
            error=s.error, page_count=s.page_count, chunk_count=s.chunk_count, quarantined=s.quarantined or [],
            pii_redactions=s.pii_redactions, guide=s.guide, meta=s.meta or {},
            stages=[st.value for st in PIPELINE_STAGES], searchable=s.active_version > 0,
            created_at=s.created_at, updated_at=s.updated_at,
        )


class NotebookOut(BaseModel):
    id: str
    name: str
    description: str
    emoji: str
    source_count: int
    ready_count: int
    created_at: datetime
    updated_at: datetime
    sources: list[SourceOut] | None = None

    @classmethod
    def of(cls, n: Notebook, sources: list[Source], include_sources: bool = False) -> NotebookOut:
        return cls(
            id=n.id, name=n.name, description=n.description, emoji=n.emoji,
            source_count=len(sources), ready_count=sum(1 for s in sources if s.active_version > 0),
            created_at=n.created_at, updated_at=n.updated_at,
            sources=[SourceOut.of(s) for s in sources] if include_sources else None,
        )


class TextSourceIn(BaseModel):
    title: str = Field(min_length=1, max_length=400)
    content: str = Field(min_length=20)


class ArxivSourceIn(BaseModel):
    arxiv_id: str = Field(pattern=r"^\d{4}\.\d{4,5}(v\d+)?$")
    title: str | None = None


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    source_ids: list[str] | None = None  # None = every searchable source in the notebook
    preset: str = "full"
    config: dict[str, Any] = Field(default_factory=dict)  # per-field overrides of the preset

    def harness_config(self) -> HarnessConfig:
        from groundwork.harness.config import preset

        return preset(self.preset, **self.config)


class MessageOut(BaseModel):
    id: str
    role: str
    content: str
    citations: list[dict]
    trace: list[dict]
    harness_config: dict
    outcome: str
    index_version: str
    source_ids: list
    latency_ms: float
    created_at: datetime
    stale: bool = False  # answered with a different source set than the notebook has now

    @classmethod
    def of(cls, m: Message, current_index_version: str | None = None) -> MessageOut:
        return cls(
            id=m.id, role=m.role, content=m.content, citations=m.citations or [], trace=m.trace or [],
            harness_config=m.harness_config or {}, outcome=m.outcome, index_version=m.index_version,
            source_ids=m.source_ids or [], latency_ms=m.latency_ms, created_at=m.created_at,
            stale=bool(m.role == "assistant" and current_index_version and m.index_version
                       and m.index_version != current_index_version),
        )


class ConversationOut(BaseModel):
    id: str
    notebook_id: str
    title: str
    created_at: datetime
    messages: list[MessageOut] | None = None

    @classmethod
    def of(cls, c: Conversation, messages: list[MessageOut] | None = None) -> ConversationOut:
        return cls(id=c.id, notebook_id=c.notebook_id, title=c.title, created_at=c.created_at, messages=messages)


class FeedbackIn(BaseModel):
    rating: int = Field(ge=-1, le=1)
    comment: str = ""


class RetrievalLabIn(BaseModel):
    query: str = Field(min_length=1)
    source_ids: list[str] | None = None
    candidates: int = 20
    rrf_k: int = 60
    rerank_model: str | None = None
    include_references: bool = False


class GuardLabIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)


class TokenizeLabIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class EmbedLabIn(BaseModel):
    # A handful of short sentences: the widget computes similarities client-side at several dimensions.
    texts: list[str] = Field(min_length=2, max_length=8)

    @field_validator("texts")
    @classmethod
    def _short(cls, v: list[str]) -> list[str]:
        v = [t.strip() for t in v]
        if any(not t or len(t) > 500 for t in v):
            raise ValueError("each text must be 1-500 characters")
        return v


class GroundingLabIn(BaseModel):
    answer: str = Field(min_length=1)
    evidence: str = Field(min_length=1)


class ChunkingLabIn(BaseModel):
    source_id: str
    chunk_tokens: int = Field(default=200, ge=32, le=2048)
    overlap_tokens: int = Field(default=0, ge=0, le=512)
