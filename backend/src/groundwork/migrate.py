"""Move a laptop (dev) installation into the server stack, without re-ingesting anything.

Dev mode keeps everything in one folder: SQLite (``groundwork.db``), embedded Qdrant (``qdrant/``) and the
parsed text, uploads and model files beside them. Compose runs Postgres and a Qdrant server instead. This
copies all three kinds of state across, so sources that took hours to parse and embed on a CPU arrive
ready to answer questions:

    docker compose run --rm -v ./data/state:/import:ro api migrate --from /import

It is idempotent for files and refuses to run against a target that already holds notebooks (pass
``--force`` to add to it anyway), so a second run cannot silently duplicate data.
"""

from __future__ import annotations

import shutil
import tempfile
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import DateTime, func, select
from sqlalchemy.ext.asyncio import create_async_engine

from groundwork.config import get_settings
from groundwork.db import Base, Notebook, engine
from groundwork.logging import get_logger

log = get_logger(__name__)
FILE_DIRS = ("parsed", "uploads", "graph", "models", "experiments")


def _staged(src: Path) -> Path:
    """Copy the source state to a writable temp dir: SQLite (WAL) and embedded Qdrant both need to write
    lock files, and the import folder is mounted read-only so the original cannot be changed."""
    tmp = Path(tempfile.mkdtemp(prefix="gw-import-"))
    for name in ("groundwork.db", "groundwork.db-wal", "groundwork.db-shm"):
        if (src / name).exists():
            shutil.copy2(src / name, tmp / name)
    if (src / "qdrant").exists():
        shutil.copytree(src / "qdrant", tmp / "qdrant")
    return tmp


def _aware(row: dict, table) -> dict:
    # SQLite returns naive datetimes; Postgres timestamptz needs them tagged (they were stored as UTC).
    for col in table.columns:
        v = row.get(col.name)
        if isinstance(col.type, DateTime) and isinstance(v, datetime) and v.tzinfo is None:
            row[col.name] = v.replace(tzinfo=UTC)
    return row


async def migrate_db(staged: Path, force: bool) -> dict[str, int]:
    src = create_async_engine(f"sqlite+aiosqlite:///{(staged / 'groundwork.db').as_posix()}")
    dst = engine()
    async with dst.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        existing = (await conn.execute(select(func.count()).select_from(Notebook.__table__))).scalar_one()
    if existing and not force:
        raise SystemExit(f"target database already has {existing} notebook(s); re-run with --force to add anyway")
    counts: dict[str, int] = {}
    async with src.connect() as s, dst.begin() as d:
        for table in Base.metadata.sorted_tables:  # parents before children (foreign keys)
            rows = [_aware(dict(r._mapping), table) for r in (await s.execute(table.select())).all()]
            if rows:
                await d.execute(table.insert(), rows)
            counts[table.name] = len(rows)
    await src.dispose()
    return counts


async def migrate_vectors(staged: Path) -> dict[str, int]:
    from qdrant_client import AsyncQdrantClient, QdrantClient, models

    s = get_settings()
    local = QdrantClient(path=str(staged / "qdrant"))
    remote = AsyncQdrantClient(url=s.qdrant_url, api_key=s.qdrant_api_key or None, timeout=120)
    counts: dict[str, int] = {}
    for c in local.get_collections().collections:
        info = local.get_collection(c.name)
        if not await remote.collection_exists(c.name):
            await remote.create_collection(
                c.name,
                vectors_config=info.config.params.vectors,
                sparse_vectors_config=info.config.params.sparse_vectors,
            )
        offset, n = None, 0
        while True:
            pts, offset = local.scroll(c.name, limit=128, offset=offset, with_payload=True, with_vectors=True)
            if pts:
                await remote.upsert(c.name, [models.PointStruct(id=p.id, vector=p.vector, payload=p.payload)
                                             for p in pts], wait=True)
                n += len(pts)
            if offset is None:
                break
        # Payload indexes are recreated by the app's ensure_collection on first use; the alias is set here.
        counts[c.name] = n
    if counts:
        target = max(counts, key=counts.get)  # dev mode has one physical collection per embedder
        await remote.update_collection_aliases(change_aliases_operations=[
            models.CreateAliasOperation(create_alias=models.CreateAlias(collection_name=target,
                                                                        alias_name=s.qdrant_collection))])
    local.close()
    await remote.close()
    return counts


def migrate_files(src: Path) -> dict[str, int]:
    dst = get_settings().data_dir
    out = {}
    for name in FILE_DIRS:
        if (src / name).exists():
            shutil.copytree(src / name, dst / name, dirs_exist_ok=True)
            out[name] = sum(1 for p in (dst / name).rglob("*") if p.is_file())
    return out


async def run(src_dir: str, force: bool = False) -> None:
    src = Path(src_dir)
    if not (src / "groundwork.db").exists():
        raise SystemExit(f"no groundwork.db in {src}")
    staged = _staged(src)
    try:
        print("tables:", await migrate_db(staged, force))
        print("vectors:", await migrate_vectors(staged))
        print("files:", migrate_files(src))
    finally:
        shutil.rmtree(staged, ignore_errors=True)
    print("migration done")
