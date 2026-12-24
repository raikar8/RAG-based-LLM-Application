"""Notebook and source endpoints."""

from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse
from sqlalchemy import select

from groundwork import services
from groundwork.api.schemas import (
    ArxivSourceIn,
    NotebookIn,
    NotebookOut,
    NotebookPatch,
    SourceOut,
    TextSourceIn,
)
from groundwork.config import get_settings
from groundwork.db import Notebook, Source, index_version, session
from groundwork.ingest.guide import make_overview
from groundwork.ingest.pipeline import find_upload
from groundwork.retrieval.store import get_store

router = APIRouter(prefix="/api", tags=["notebooks"])


async def _sources(db, notebook_id: str) -> list[Source]:
    return list(
        (await db.execute(select(Source).where(Source.notebook_id == notebook_id).order_by(Source.created_at)))
        .scalars().all()
    )


async def _notebook_or_404(db, notebook_id: str) -> Notebook:
    nb = await db.get(Notebook, notebook_id)
    if nb is None:
        raise HTTPException(404, "notebook not found")
    return nb


@router.get("/notebooks", response_model=list[NotebookOut])
async def list_notebooks():
    async with session() as db:
        nbs = (await db.execute(select(Notebook).order_by(Notebook.updated_at.desc()))).scalars().all()
        return [NotebookOut.of(n, await _sources(db, n.id)) for n in nbs]


@router.post("/notebooks", response_model=NotebookOut, status_code=201)
async def create_notebook(body: NotebookIn):
    async with session() as db:
        nb = Notebook(name=body.name, description=body.description, emoji=body.emoji)
        db.add(nb)
        await db.commit()
        await db.refresh(nb)
        return NotebookOut.of(nb, [], include_sources=True)


@router.get("/notebooks/{notebook_id}", response_model=NotebookOut)
async def get_notebook(notebook_id: str):
    async with session() as db:
        nb = await _notebook_or_404(db, notebook_id)
        return NotebookOut.of(nb, await _sources(db, notebook_id), include_sources=True)


@router.patch("/notebooks/{notebook_id}", response_model=NotebookOut)
async def patch_notebook(notebook_id: str, body: NotebookPatch):
    async with session() as db:
        nb = await _notebook_or_404(db, notebook_id)
        for k, v in body.model_dump(exclude_none=True).items():
            setattr(nb, k, v)
        await db.commit()
        await db.refresh(nb)
        return NotebookOut.of(nb, await _sources(db, notebook_id), include_sources=True)


@router.delete("/notebooks/{notebook_id}", status_code=204)
async def delete_notebook(notebook_id: str):
    async with session() as db:
        nb = await _notebook_or_404(db, notebook_id)
        ids = [s.id for s in await _sources(db, notebook_id)]
    for sid in ids:
        await services.delete_source(sid)
    async with session() as db:
        nb = await db.get(Notebook, notebook_id)
        if nb:
            await db.delete(nb)
            await db.commit()


@router.get("/notebooks/{notebook_id}/overview")
async def get_overview(notebook_id: str):
    async with session() as db:
        nb = await _notebook_or_404(db, notebook_id)
        current = await index_version(db, notebook_id)
        return {
            "overview": (nb.overview or {}).get("text"),
            "stale": nb.overview_index_version != current,
            "index_version": current,
        }


@router.post("/notebooks/{notebook_id}/overview")
async def refresh_overview(notebook_id: str):
    """Regenerate the notebook overview from the source guides (only if the source set changed)."""
    async with session() as db:
        nb = await _notebook_or_404(db, notebook_id)
        current = await index_version(db, notebook_id)
        if nb.overview and nb.overview_index_version == current:
            return {"overview": nb.overview.get("text"), "stale": False, "index_version": current}
        guides = {s.id: (s.title, (s.guide or {}).get("summary", ""))
                  for s in await _sources(db, notebook_id) if s.guide and s.active_version > 0}
    if not guides:
        raise HTTPException(409, "no source guides yet: add a source and wait for it to be ready")
    text = await make_overview(guides)
    async with session() as db:
        nb = await db.get(Notebook, notebook_id)
        nb.overview = {"text": text}
        nb.overview_index_version = current
        await db.commit()
    return {"overview": text, "stale": False, "index_version": current}


# ------------------------------------------------------------------------------------------- sources
@router.get("/notebooks/{notebook_id}/sources", response_model=list[SourceOut])
async def list_sources(notebook_id: str):
    async with session() as db:
        await _notebook_or_404(db, notebook_id)
        return [SourceOut.of(s) for s in await _sources(db, notebook_id)]


async def _add(notebook_id: str, data: bytes, filename: str, title: str | None, meta: dict | None = None):
    async with session() as db:
        await _notebook_or_404(db, notebook_id)
    try:
        src, created = await services.add_source(notebook_id, data, filename, title, meta)
    except services.SourceError as e:
        raise HTTPException(400, str(e)) from e
    return {"source": SourceOut.of(src), "created": created,
            "message": None if created else "This file is already in the notebook (identical content)."}


@router.post("/notebooks/{notebook_id}/sources", status_code=201)
async def upload_source(notebook_id: str, file: UploadFile = File(...), title: str | None = Form(None)):
    return await _add(notebook_id, await file.read(), file.filename or "upload.pdf", title)


@router.post("/notebooks/{notebook_id}/sources/text", status_code=201)
async def add_text_source(notebook_id: str, body: TextSourceIn):
    return await _add(notebook_id, f"# {body.title}\n\n{body.content}".encode(), f"{body.title[:60]}.md", body.title)


@router.post("/notebooks/{notebook_id}/sources/arxiv", status_code=201)
async def add_arxiv_source(notebook_id: str, body: ArxivSourceIn):
    try:
        data = await services.fetch_arxiv(body.arxiv_id)
    except Exception as e:
        raise HTTPException(502, f"could not fetch arXiv:{body.arxiv_id}: {e}") from e
    return await _add(notebook_id, data, f"{body.arxiv_id}.pdf", body.title, {"arxiv_id": body.arxiv_id})


@router.get("/sources/{source_id}", response_model=SourceOut)
async def get_source(source_id: str):
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            raise HTTPException(404, "source not found")
        return SourceOut.of(src)


@router.get("/sources/{source_id}/chunks")
async def source_chunks(source_id: str):
    chunks = await get_store().source_chunks(source_id)
    return [{k: c.get(k) for k in ("id", "chunk_index", "text", "headings", "page_start", "page_end",
                                   "section_kind", "token_count")} for c in chunks]


@router.get("/sources/{source_id}/file")
async def source_file(source_id: str):
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            raise HTTPException(404, "source not found")
        version = src.active_version or src.version
    path = find_upload(source_id, version)
    if path is None:
        raise HTTPException(404, "file not found")
    media = "application/pdf" if path.suffix == ".pdf" else "text/plain"
    return FileResponse(path, media_type=media, headers={"Content-Disposition": "inline"})


@router.get("/sources/{source_id}/markdown", response_class=PlainTextResponse)
async def source_markdown(source_id: str):
    async with session() as db:
        src = await db.get(Source, source_id)
        if src is None:
            raise HTTPException(404, "source not found")
    p = get_settings().parsed_dir / source_id / f"v{src.active_version or src.version}.md"
    if not p.exists():
        raise HTTPException(404, "not parsed yet")
    return p.read_text(encoding="utf-8")


@router.post("/sources/{source_id}/replace", response_model=SourceOut)
async def replace_source(source_id: str, file: UploadFile = File(...)):
    try:
        return SourceOut.of(await services.replace_source(source_id, await file.read(), file.filename or "upload.pdf"))
    except services.SourceError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/sources/{source_id}/retry", response_model=SourceOut)
async def retry_source(source_id: str):
    try:
        return SourceOut.of(await services.retry_source(source_id))
    except services.SourceError as e:
        raise HTTPException(404, str(e)) from e


@router.post("/sources/{source_id}/reprocess", response_model=SourceOut)
async def reprocess_source(source_id: str):
    """Re-ingest the same file as version n+1; version n keeps answering until n+1 is live."""
    try:
        return SourceOut.of(await services.reprocess_source(source_id))
    except services.SourceError as e:
        raise HTTPException(400, str(e)) from e


@router.delete("/sources/{source_id}", status_code=204)
async def delete_source(source_id: str):
    await services.delete_source(source_id)
