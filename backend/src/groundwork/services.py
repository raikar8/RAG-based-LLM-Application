"""Source lifecycle operations shared by the API and the CLI: add, replace, retry, delete."""

from __future__ import annotations

import contextlib
import hashlib
import shutil
from pathlib import Path

import httpx
from sqlalchemy import select

from groundwork.config import get_settings
from groundwork.db import Source, SourceStatus, session
from groundwork.ingest import worker
from groundwork.ingest.pipeline import find_upload, upload_path
from groundwork.retrieval.store import get_store

ALLOWED = {".pdf": "pdf", ".md": "markdown", ".markdown": "markdown", ".txt": "markdown",
           ".html": "html", ".htm": "html", ".docx": "docx"}


class SourceError(ValueError):
    pass


def _kind_and_suffix(filename: str) -> tuple[str, str]:
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED:
        raise SourceError(f"unsupported file type '{suffix}'. Allowed: {', '.join(sorted(ALLOWED))}")
    kind = ALLOWED[suffix]
    return kind, (".md" if suffix == ".txt" else suffix)


def _check_size(data: bytes) -> None:
    limit = get_settings().max_upload_mb * 1024 * 1024
    if len(data) > limit:
        raise SourceError(f"file is larger than {get_settings().max_upload_mb} MB")
    if not data:
        raise SourceError("file is empty")


async def add_source(
    notebook_id: str, data: bytes, filename: str, title: str | None = None, meta: dict | None = None
) -> tuple[Source, bool]:
    """Returns (source, created). Uploading identical bytes twice is a no-op (content-addressed dedup)."""
    _check_size(data)
    kind, suffix = _kind_and_suffix(filename)
    if kind == "pdf" and not data.startswith(b"%PDF"):
        raise SourceError("the file does not look like a PDF")
    digest = hashlib.sha256(data).hexdigest()
    async with session() as db:
        existing = (
            await db.execute(select(Source).where(Source.notebook_id == notebook_id, Source.sha256 == digest))
        ).scalars().first()
        if existing:
            return existing, False
        src = Source(
            notebook_id=notebook_id,
            title=(title or Path(filename).stem)[:400],
            kind=kind,
            filename=filename[:400],
            sha256=digest,
            version=1,
            status=SourceStatus.queued.value,
            meta={**(meta or {}), "title_from": "user" if title else "filename", "bytes": len(data)},
        )
        db.add(src)
        await db.commit()
        await db.refresh(src)
    upload_path(src.id, 1, suffix).write_bytes(data)
    worker.notify()
    return src, True


async def replace_source(source_id: str, data: bytes, filename: str) -> Source:
    """New version of an existing source. v1 stays searchable until v2 is fully indexed, then is removed."""
    _check_size(data)
    _, suffix = _kind_and_suffix(filename)
    digest = hashlib.sha256(data).hexdigest()
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            raise SourceError("source not found")
        if src.sha256 == digest:
            return src
        src.version += 1
        src.sha256 = digest
        src.filename = filename[:400]
        src.status = SourceStatus.queued.value
        src.progress = 0.0
        src.error = ""
        src.attempts = 0
        await db.commit()
        await db.refresh(src)
    upload_path(src.id, src.version, suffix).write_bytes(data)
    worker.notify()
    return src


async def reprocess_source(source_id: str) -> Source:
    """Re-run ingestion on the same file as a new version (e.g. after a scanner or chunker change).

    Unlike retry (meant for failed jobs), this never touches the live version: version n keeps serving
    until version n+1 is fully indexed and flipped live atomically.
    """
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            raise SourceError("source not found")
        if src.status not in (SourceStatus.ready.value, SourceStatus.failed.value):
            raise SourceError("source is still being processed")
        current = find_upload(src.id, src.version)
        if current is None:
            raise SourceError("original file not found; upload it again with Replace")
        src.version += 1
        src.status = SourceStatus.queued.value
        src.progress = 0.0
        src.error = ""
        src.attempts = 0
        await db.commit()
        await db.refresh(src)
    shutil.copyfile(current, upload_path(src.id, src.version, current.suffix))
    worker.notify()
    return src


async def retry_source(source_id: str) -> Source:
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            raise SourceError("source not found")
        src.status = SourceStatus.queued.value
        src.attempts = 0
        src.error = ""
        src.progress = 0.0
        await db.commit()
        await db.refresh(src)
    worker.notify()
    return src


async def delete_source(source_id: str) -> None:
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            return
        src.status = SourceStatus.deleting.value
        await db.commit()
    with contextlib.suppress(Exception):  # the collection may not exist yet if nothing was ever indexed
        await get_store().delete_source(source_id)
    s = get_settings()
    for d in (s.uploads_dir / source_id, s.parsed_dir / source_id):
        shutil.rmtree(d, ignore_errors=True)
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is not None:
            await db.delete(src)
            await db.commit()


async def fetch_arxiv(arxiv_id: str) -> bytes:
    async with httpx.AsyncClient(timeout=60, follow_redirects=True) as client:
        r = await client.get(f"https://arxiv.org/pdf/{arxiv_id}", headers={"User-Agent": "groundwork"})
        r.raise_for_status()
        if not r.content.startswith(b"%PDF"):
            raise SourceError("arXiv did not return a PDF")
        return r.content
