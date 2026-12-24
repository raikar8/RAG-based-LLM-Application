"""Ingestion worker: a durable queue on top of the ``sources`` table.

Claiming uses an optimistic compare-and-set (``UPDATE ... WHERE id=? AND status='queued'``), which is
safe with any number of workers on Postgres and with the single embedded worker on SQLite. Scale
ingestion by running more ``groundwork worker`` processes; the API tier stays stateless.

Crash safety: a job that was claimed but never finished (worker killed mid-way) is re-queued after
``STALE_AFTER`` and retried up to ``MAX_ATTEMPTS`` times. Because ingestion is idempotent, a retry is safe.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import socket
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, select, update

from groundwork.config import get_settings
from groundwork.db import Source, SourceStatus, session
from groundwork.ingest.pipeline import ingest_source
from groundwork.logging import get_logger
from groundwork.observability.metrics import INGEST_QUEUE

log = get_logger(__name__)
STALE_AFTER = timedelta(minutes=30)
MAX_ATTEMPTS = 3
IN_FLIGHT = [s.value for s in (SourceStatus.parsing, SourceStatus.chunking, SourceStatus.scanning,
                               SourceStatus.embedding, SourceStatus.indexing, SourceStatus.guiding)]

wake_event = asyncio.Event()


def notify() -> None:
    """Called by the API after enqueueing, so the embedded worker starts immediately."""
    wake_event.set()


async def recover_stale(worker_id: str, *, all_in_flight: bool = False) -> int:
    """Re-queue jobs abandoned by a dead worker (or, at startup of the only worker, all of them)."""
    cutoff = datetime.now(UTC) - STALE_AFTER
    async with session() as db:
        cond = Source.status.in_(IN_FLIGHT)
        if not all_in_flight:
            cond = and_(cond, Source.locked_at < cutoff)
        res = await db.execute(
            update(Source).where(cond, Source.attempts < MAX_ATTEMPTS)
            .values(status=SourceStatus.queued.value, locked_by="")
        )
        await db.commit()
        # Jobs that already used every attempt are not retried forever: mark them failed so the UI shows
        # the error and the user can retry deliberately (retry resets the attempt counter).
        gave_up = await db.execute(
            update(Source).where(cond, Source.attempts >= MAX_ATTEMPTS)
            .values(status=SourceStatus.failed.value, locked_by="",
                    error=f"Gave up after {MAX_ATTEMPTS} attempts (the worker stopped mid-job each time). "
                          "Retry to start again.")
        )
        await db.commit()
        if res.rowcount:
            log.warning("worker.requeued_stale", count=res.rowcount, worker=worker_id)
        if gave_up.rowcount:
            log.error("worker.gave_up", count=gave_up.rowcount, worker=worker_id)
        return res.rowcount or 0


async def claim_next(worker_id: str) -> str | None:
    async with session() as db:
        queued = (
            await db.execute(
                select(Source.id).where(Source.status == SourceStatus.queued.value)
                .order_by(Source.created_at).limit(5)
            )
        ).scalars().all()
        INGEST_QUEUE.set(len(queued))
        for sid in queued:
            res = await db.execute(
                update(Source)
                .where(Source.id == sid, Source.status == SourceStatus.queued.value)
                .values(status=SourceStatus.parsing.value, locked_by=worker_id, locked_at=datetime.now(UTC),
                        attempts=Source.attempts + 1, error="")
            )
            await db.commit()
            if res.rowcount == 1:
                return sid
    return None


async def run_worker(stop: asyncio.Event | None = None, *, embedded: bool = True) -> None:
    worker_id = f"{socket.gethostname()}:{os.getpid()}"
    poll = get_settings().worker_poll_s
    # The embedded (single) worker owns every in-flight job at startup; a pool worker only takes stale ones.
    await recover_stale(worker_id, all_in_flight=embedded)
    log.info("worker.started", worker=worker_id)
    busy = False
    while not (stop and stop.is_set()):
        try:
            sid = await claim_next(worker_id)
        except Exception:
            log.exception("worker.claim_failed")
            sid = None
        if sid:
            await ingest_source(sid)
            busy = True
            continue
        if busy:  # queue just drained: give the parser's memory back until the next burst
            from groundwork.ingest.parser import release_models

            await asyncio.to_thread(release_models)
            log.info("worker.idle_released_parser", worker=worker_id)
            busy = False
        wake_event.clear()
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(wake_event.wait(), timeout=poll * 5)
        if not embedded:
            await recover_stale(worker_id)
