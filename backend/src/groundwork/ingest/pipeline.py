"""Source ingestion: what happens when a source is added to a notebook.

    queued -> parsing -> chunking -> scanning -> embedding -> indexing -> guiding -> ready
                                                                              (or failed)

Properties that make adding / replacing / removing sources safe:

* **Idempotent.** Point ids are uuid5(source_id, version, chunk_index), so a retried job overwrites
  its own partial writes instead of duplicating them.
* **Isolated.** Only the new source is processed. Contextual chunk headers come from the source's own
  structure, and BM25 IDF is computed by Qdrant at query time, so existing sources are never
  re-encoded when the corpus grows.
* **Invisible until complete.** Chunks are written with ``active=false``; one call flips the whole
  version live (and removes older versions). A half-indexed source can never answer a question.
* **Scanned at the door.** Chunks that look like prompt injections are quarantined (indirect
  injection is the main RAG-specific attack). High-risk PII is redacted before embedding.
* **Derived state is invalidated, not patched.** The notebook overview, answer caches and eval
  baselines are keyed by the notebook's index version, which changes when this source goes live.
"""

from __future__ import annotations

import asyncio
import time
from pathlib import Path

from sqlalchemy import select

from groundwork.config import get_settings
from groundwork.db import Source, SourceStatus, session
from groundwork.guardrails.injection import check_injection_batch
from groundwork.guardrails.pii import redact_batch
from groundwork.ingest import parser
from groundwork.ingest.guide import make_guide
from groundwork.logging import get_logger
from groundwork.observability.metrics import INGEST_JOBS, INGEST_QUARANTINED, INGEST_STAGE
from groundwork.retrieval.embeddings import dense_embedder, sparse_embedder
from groundwork.retrieval.store import ChunkRecord, get_store

log = get_logger(__name__)

STAGE_PROGRESS = {
    SourceStatus.parsing: 0.05,
    SourceStatus.chunking: 0.35,
    SourceStatus.scanning: 0.45,
    SourceStatus.embedding: 0.55,
    SourceStatus.indexing: 0.85,
    SourceStatus.guiding: 0.92,
    SourceStatus.ready: 1.0,
}


def upload_path(source_id: str, version: int, suffix: str) -> Path:
    d = get_settings().uploads_dir / source_id
    d.mkdir(parents=True, exist_ok=True)
    return d / f"v{version}{suffix}"


def find_upload(source_id: str, version: int) -> Path | None:
    d = get_settings().uploads_dir / source_id
    matches = sorted(d.glob(f"v{version}.*")) if d.exists() else []
    return matches[0] if matches else None


class Stage:
    """Context manager that moves the source to a stage, times it, and records the timing."""

    def __init__(self, source_id: str, stage: SourceStatus, timings: dict) -> None:
        self.source_id, self.stage, self.timings = source_id, stage, timings

    async def __aenter__(self):
        await set_status(self.source_id, self.stage, progress=STAGE_PROGRESS[self.stage])
        self.t0 = time.perf_counter()
        return self

    async def __aexit__(self, exc_type, exc, tb):
        dt = time.perf_counter() - self.t0
        self.timings[self.stage.value] = round(dt, 2)
        INGEST_STAGE.labels(stage=self.stage.value).observe(dt)
        return False


async def set_status(source_id: str, status: SourceStatus, **fields) -> None:
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            return
        src.status = status.value
        for k, v in fields.items():
            setattr(src, k, v)
        await db.commit()


async def ingest_source(source_id: str) -> None:
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            return
        notebook_id, version, title = src.notebook_id, src.version, src.title
        meta = dict(src.meta or {})
    path = find_upload(source_id, version)
    if path is None:
        await set_status(source_id, SourceStatus.failed, error="uploaded file is missing")
        return

    timings: dict[str, float] = {}
    t_start = time.perf_counter()
    log.info("ingest.start", source_id=source_id, version=version, file=path.name)
    try:
        # 1. parse: layout analysis, reading order, tables
        async with Stage(source_id, SourceStatus.parsing, timings):
            doc = await asyncio.to_thread(parser.convert, path)
            if meta.get("title_from") == "filename":
                title = parser.title_of(doc, title)
            markdown = await asyncio.to_thread(doc.export_to_markdown)
            out_dir = get_settings().parsed_dir / source_id
            out_dir.mkdir(parents=True, exist_ok=True)
            (out_dir / f"v{version}.md").write_text(markdown, encoding="utf-8")
            page_count = len(getattr(doc, "pages", {}) or {})

        # 2. chunk: structure-aware, token-bounded, with heading breadcrumbs + pages
        async with Stage(source_id, SourceStatus.chunking, timings):
            chunks = await asyncio.to_thread(parser.chunk_document, doc)
            if not chunks:
                raise ValueError("no text could be extracted (scanned PDF? enable GW_DOCLING_OCR)")

        # 3. scan: quarantine injection-like chunks, redact high-risk PII
        async with Stage(source_id, SourceStatus.scanning, timings):
            # Scan the chunk *with* its heading breadcrumb. Measured on this corpus: bare linearised result
            # tables ("BERTBASE, QQP 363k = 71.2. ...") scored up to 0.98 on the injection classifier (a false
            # positive), but 0.51-0.79 with their section heading in front, while planted attacks inside the
            # same tables still scored 1.000. Context keeps the classifier in distribution.
            verdicts = await check_injection_batch([c.embed_text for c in chunks])
            quarantined, kept = [], []
            for c, v in zip(chunks, verdicts, strict=True):
                if v.flagged:
                    quarantined.append({"page": c.page_start, "score": v.score, "preview": c.text[:240],
                                        "section": " > ".join(c.headings)})
                else:
                    kept.append(c)
            INGEST_QUARANTINED.inc(len(quarantined))
            redactions = 0
            red_text = await redact_batch([c.text for c in kept])
            red_embed = await redact_batch([c.embed_text for c in kept])
            for c, rt, re_ in zip(kept, red_text, red_embed, strict=True):
                redactions += rt.count
                c.text, c.embed_text = rt.text, re_.text
            records = [
                ChunkRecord(
                    notebook_id=notebook_id, source_id=source_id, version=version, chunk_index=i,
                    text=c.text, embed_text=f"{title}\n{c.embed_text}", title=title, headings=c.headings,
                    page_start=c.page_start, page_end=c.page_end, section_kind=c.kind, token_count=c.token_count,
                )
                for i, c in enumerate(kept)
            ]

        # 4. embed: dense (semantic) + sparse (BM25 term frequencies)
        async with Stage(source_id, SourceStatus.embedding, timings):
            texts = [r.embed_text for r in records]
            dense: list[list[float]] = []
            batch = 32
            for i in range(0, len(texts), batch):
                dense.extend(await dense_embedder().embed_documents(texts[i : i + batch]))
                frac = STAGE_PROGRESS[SourceStatus.embedding] + 0.28 * min(1.0, (i + batch) / max(1, len(texts)))
                await set_status(source_id, SourceStatus.embedding, progress=round(frac, 3))
            sparse = await sparse_embedder().embed_documents(texts)

        # 5. index: write inactive, then flip this version live and drop older versions
        async with Stage(source_id, SourceStatus.indexing, timings):
            store = get_store()
            await store.ensure_collection(dense_embedder().model_id, len(dense[0]))
            await store.upsert(records, dense, sparse)
            await store.activate_version(source_id, version)
            async with session() as db:
                src = await db.get(Source, source_id)
                src.active_version = version
                src.title = title
                src.page_count = page_count
                src.chunk_count = len(records)
                src.quarantined = quarantined
                src.pii_redactions = redactions
                await db.commit()

        # 6. guide: summary, key topics, suggested questions (non-fatal)
        async with Stage(source_id, SourceStatus.guiding, timings):
            try:
                g = await make_guide(title, [r.__dict__ | {"section_kind": r.section_kind} for r in records])
                guide = g.model_dump()
            except Exception as e:  # the source is already searchable; a missing guide is cosmetic
                log.warning("ingest.guide_failed", source_id=source_id, error=str(e))
                guide = None

        timings["total"] = round(time.perf_counter() - t_start, 2)
        async with session() as db:
            src = await db.get(Source, source_id)
            src.guide = guide
            src.status = SourceStatus.ready.value
            src.progress = 1.0
            src.error = ""
            src.locked_by = ""
            src.meta = {**(src.meta or {}), "timings": timings, "embed_model": dense_embedder().model_id}
            await db.commit()
        INGEST_JOBS.labels(status="ready").inc()
        log.info("ingest.done", source_id=source_id, chunks=len(records), quarantined=len(quarantined), **timings)
    except Exception as e:
        log.exception("ingest.failed", source_id=source_id)
        INGEST_JOBS.labels(status="failed").inc()
        async with session() as db:
            src = await db.get(Source, source_id)
            if src is not None:
                src.status = SourceStatus.failed.value
                src.error = f"{type(e).__name__}: {e}"[:2000]
                src.locked_by = ""
                src.meta = {**(src.meta or {}), "timings": timings}
                await db.commit()


async def pending_count() -> int:
    async with session() as db:
        rows = (await db.execute(select(Source.id).where(Source.status == SourceStatus.queued.value))).all()
        return len(rows)
