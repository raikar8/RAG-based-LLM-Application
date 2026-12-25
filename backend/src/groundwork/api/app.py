"""FastAPI application factory."""

from __future__ import annotations

import asyncio
import contextlib
import time
import uuid

import structlog
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from prometheus_fastapi_instrumentator import Instrumentator

from groundwork.api import routes_chat, routes_lab, routes_labs, routes_notebooks, routes_ops
from groundwork.config import get_settings
from groundwork.db import init_db
from groundwork.ingest.worker import run_worker
from groundwork.logging import configure_logging, get_logger

log = get_logger(__name__)


async def _warmup() -> None:
    """Load the local models in the background so the first question is not paying for it."""
    from groundwork.guardrails.grounding import _model as hhem
    from groundwork.guardrails.injection import _pipe as injection
    from groundwork.retrieval.embeddings import dense_embedder, sparse_embedder
    from groundwork.retrieval.rerank import get_reranker

    t0 = time.perf_counter()
    for name, fn in [("sparse", sparse_embedder), ("reranker", get_reranker), ("injection", injection),
                     ("grounding", hhem)]:
        try:
            await asyncio.to_thread(fn)
        except Exception as e:
            log.warning("warmup.failed", component=name, error=str(e))
    try:
        await dense_embedder().dim()
    except Exception as e:
        log.warning("warmup.failed", component="dense", error=str(e))
    log.info("warmup.done", seconds=round(time.perf_counter() - t0, 1))


async def _export_drift(stop: asyncio.Event) -> None:
    """The drift job runs as a separate process; publish its latest result as Prometheus gauges."""
    from groundwork.drift import export_gauges

    while not stop.is_set():
        try:
            export_gauges()
        except Exception as e:
            log.warning("drift.export_failed", error=str(e))
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(stop.wait(), timeout=60)


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    configure_logging(s.log_level, s.log_json)
    await init_db()
    stop = asyncio.Event()
    tasks = [asyncio.create_task(_warmup()), asyncio.create_task(_export_drift(stop))]
    if s.worker_embedded:
        tasks.append(asyncio.create_task(run_worker(stop, embedded=True)))
    log.info("app.started", env=s.env, llm=s.llm_model, embedded_worker=s.worker_embedded)
    yield
    stop.set()
    for t in tasks:
        t.cancel()


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(
        title="Groundwork API",
        version="0.1.0",
        description="NotebookLM-style research notebook with a visible, measured harness (open models only).",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware, allow_origins=s.cors_origins, allow_methods=["*"], allow_headers=["*"],
        # In development any localhost port may host the UI (dev servers move ports when one is taken).
        allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?" if s.env == "dev" else None,
        allow_credentials=True,
    )

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        rid = request.headers.get("x-request-id") or uuid.uuid4().hex[:16]
        structlog.contextvars.bind_contextvars(request_id=rid, path=request.url.path)
        try:
            response = await call_next(request)
        finally:
            structlog.contextvars.clear_contextvars()
        response.headers["x-request-id"] = rid
        return response

    routers = (routes_notebooks.router, routes_chat.router, routes_lab.router, routes_labs.router, routes_ops.router)
    for r in routers:
        app.include_router(r)
    Instrumentator(excluded_handlers=["/metrics"]).instrument(app).expose(app, include_in_schema=False)
    return app


app = create_app()
