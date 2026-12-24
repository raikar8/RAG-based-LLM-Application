"""Metadata store: notebooks, sources (also the ingestion job queue), conversations, feedback, query logs.

Vectors live in Qdrant; everything relational lives here. SQLite in dev, Postgres in production
(same SQLAlchemy models; switch with GW_DATABASE_URL).

Design note: the ``sources`` table doubles as a durable job queue. A source row with status
``queued`` is a pending ingestion job; workers claim rows atomically (``FOR UPDATE SKIP LOCKED`` on
Postgres), so ingestion scales horizontally by running more worker processes, with no extra broker.
"""

from __future__ import annotations

import enum
import hashlib
import uuid
from datetime import UTC, datetime

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from groundwork.config import get_settings


def _uuid() -> str:
    return uuid.uuid4().hex


def _now() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    type_annotation_map = {dict: JSON, list: JSON}


class SourceStatus(enum.StrEnum):
    queued = "queued"
    parsing = "parsing"
    chunking = "chunking"
    scanning = "scanning"
    embedding = "embedding"
    indexing = "indexing"
    guiding = "guiding"
    ready = "ready"
    failed = "failed"
    deleting = "deleting"


# Stages a source walks through, in order. The UI renders these as a progress stepper.
PIPELINE_STAGES: list[SourceStatus] = [
    SourceStatus.queued,
    SourceStatus.parsing,
    SourceStatus.chunking,
    SourceStatus.scanning,
    SourceStatus.embedding,
    SourceStatus.indexing,
    SourceStatus.guiding,
    SourceStatus.ready,
]


class Notebook(Base):
    __tablename__ = "notebooks"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    emoji: Mapped[str] = mapped_column(String(8), default="📓")
    overview: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    overview_index_version: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    sources: Mapped[list[Source]] = relationship(back_populates="notebook", cascade="all, delete-orphan")


class Source(Base):
    __tablename__ = "sources"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    notebook_id: Mapped[str] = mapped_column(ForeignKey("notebooks.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(400))
    kind: Mapped[str] = mapped_column(String(16), default="pdf")  # pdf | text | markdown
    filename: Mapped[str] = mapped_column(String(400), default="")
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    active_version: Mapped[int] = mapped_column(Integer, default=0)  # 0 = nothing searchable yet
    status: Mapped[str] = mapped_column(String(16), default=SourceStatus.queued, index=True)
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    error: Mapped[str] = mapped_column(Text, default="")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    locked_by: Mapped[str] = mapped_column(String(64), default="")
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    page_count: Mapped[int] = mapped_column(Integer, default=0)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)
    quarantined: Mapped[list] = mapped_column(JSON, default=list)  # chunks blocked by ingestion guardrails
    pii_redactions: Mapped[int] = mapped_column(Integer, default=0)
    guide: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # summary, topics, suggested questions
    meta: Mapped[dict] = mapped_column(JSON, default=dict)  # arxiv id, authors, stage timings ...
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    notebook: Mapped[Notebook] = relationship(back_populates="sources")


class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    notebook_id: Mapped[str] = mapped_column(ForeignKey("notebooks.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200), default="New conversation")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    messages: Mapped[list[Message]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan", order_by="Message.created_at"
    )


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(16))  # user | assistant
    content: Mapped[str] = mapped_column(Text)
    citations: Mapped[list] = mapped_column(JSON, default=list)
    trace: Mapped[list] = mapped_column(JSON, default=list)  # harness steps, for the "show the harness" view
    harness_config: Mapped[dict] = mapped_column(JSON, default=dict)
    outcome: Mapped[str] = mapped_column(String(24), default="")  # answered | abstained | blocked | error
    index_version: Mapped[str] = mapped_column(String(64), default="")  # which source set answered it
    source_ids: Mapped[list] = mapped_column(JSON, default=list)
    latency_ms: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    conversation: Mapped[Conversation] = relationship(back_populates="messages")


class Feedback(Base):
    __tablename__ = "feedback"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    message_id: Mapped[str] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    rating: Mapped[int] = mapped_column(Integer)  # +1 / -1
    comment: Mapped[str] = mapped_column(Text, default="")
    exported: Mapped[bool] = mapped_column(Boolean, default=False)  # copied into the regression dataset?
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class QueryLog(Base):
    """One row per answered question: the raw material for drift detection and online evals."""

    __tablename__ = "query_log"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    notebook_id: Mapped[str] = mapped_column(String(32), index=True)
    message_id: Mapped[str] = mapped_column(String(32), default="")
    question: Mapped[str] = mapped_column(Text)
    standalone_question: Mapped[str] = mapped_column(Text, default="")
    route: Mapped[str] = mapped_column(String(24), default="")
    outcome: Mapped[str] = mapped_column(String(24), default="")
    n_candidates: Mapped[int] = mapped_column(Integer, default=0)
    top_rerank_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    mean_rerank_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    grounding_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    retrieval_attempts: Mapped[int] = mapped_column(Integer, default=0)
    generation_attempts: Mapped[int] = mapped_column(Integer, default=0)
    latency_ms: Mapped[float] = mapped_column(Float, default=0.0)
    ttft_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    stage_ms: Mapped[dict] = mapped_column(JSON, default=dict)
    guard_flags: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


# ---------------------------------------------------------------------------------------------------
_engine: AsyncEngine | None = None
_sessionmaker: async_sessionmaker[AsyncSession] | None = None


def engine() -> AsyncEngine:
    global _engine, _sessionmaker
    if _engine is None:
        url = get_settings().resolved_database_url
        kwargs: dict = {"pool_pre_ping": True}
        if url.startswith("sqlite"):
            kwargs["connect_args"] = {"timeout": 30}
        _engine = create_async_engine(url, **kwargs)
        _sessionmaker = async_sessionmaker(_engine, expire_on_commit=False)
    return _engine


def session() -> AsyncSession:
    engine()
    assert _sessionmaker is not None
    return _sessionmaker()


async def init_db() -> None:
    """Create tables. (A real deployment would run Alembic migrations; see docs/DEPLOYMENT.md.)"""
    async with engine().begin() as conn:
        if conn.dialect.name == "sqlite":
            await conn.exec_driver_sql("PRAGMA journal_mode=WAL")
        await conn.run_sync(Base.metadata.create_all)


async def index_version(db: AsyncSession, notebook_id: str, source_ids: list[str] | None = None) -> str:
    """Fingerprint of the searchable source set (ids + active versions).

    It changes whenever a source is added, replaced or removed, so anything derived from the source
    set (answer caches, the notebook overview, eval baselines) can be invalidated by comparing it.
    """
    rows = (
        await db.execute(
            select(Source.id, Source.active_version).where(
                Source.notebook_id == notebook_id, Source.active_version > 0
            )
        )
    ).all()
    parts = sorted(f"{sid}:{v}" for sid, v in rows if source_ids is None or sid in source_ids)
    return hashlib.sha256("|".join(parts).encode()).hexdigest()[:16]
