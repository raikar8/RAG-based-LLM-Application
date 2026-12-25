"""Command line: `groundwork serve | worker | seed | add | process`."""

from __future__ import annotations

import argparse
import asyncio
import re
from pathlib import Path

from groundwork.config import get_settings
from groundwork.logging import configure_logging


def _parse_manifest() -> tuple[dict, list[dict]]:
    import yaml

    data = yaml.safe_load((get_settings().corpus_dir / "corpus.yaml").read_text(encoding="utf-8"))
    return data["notebook"], data["sources"]


async def _seed(include_all: bool, process: bool) -> None:
    from sqlalchemy import select

    from groundwork import services
    from groundwork.db import Notebook, init_db, session

    await init_db()
    nb_meta, sources = _parse_manifest()
    corpus = get_settings().corpus_dir
    async with session() as db:
        nb = (await db.execute(select(Notebook).where(Notebook.name == nb_meta["name"]))).scalars().first()
        if nb is None:
            nb = Notebook(name=nb_meta["name"], description=nb_meta.get("description", ""), emoji="🧠")
            db.add(nb)
            await db.commit()
            await db.refresh(nb)
    print(f"notebook {nb.id}  {nb.name}")
    for s in sources:
        if not include_all and not s.get("seed", False):
            continue
        pdf = corpus / "raw" / f"{s['arxiv_id']}.pdf"
        if not pdf.exists():
            print(f"  missing {pdf.name}: run `python scripts/download_corpus.py` first")
            continue
        src, created = await services.add_source(
            nb.id, pdf.read_bytes(), pdf.name, s["title"], {"arxiv_id": s["arxiv_id"], "year": s.get("year"),
                                                            "license": s.get("license")}
        )
        print(f"  {'queued ' if created else 'exists '} {src.id}  {src.title}")
    if process:
        await _process()


async def _add(notebook_id: str, file: str | None, arxiv: str | None, title: str | None, process: bool) -> None:
    from groundwork import services
    from groundwork.db import init_db

    await init_db()
    if arxiv:
        data, name = await services.fetch_arxiv(arxiv), f"{arxiv}.pdf"
    else:
        p = Path(file)
        data, name = p.read_bytes(), p.name
    src, created = await services.add_source(notebook_id, data, name, title, {"arxiv_id": arxiv} if arxiv else None)
    print(f"{'queued' if created else 'already present'}: {src.id} {src.title}")
    if process:
        await _process()


async def _process() -> None:
    """Drain the ingestion queue in this process, then exit (for when the API is not running)."""
    from groundwork.db import init_db
    from groundwork.ingest.pipeline import ingest_source, pending_count
    from groundwork.ingest.worker import claim_next, recover_stale

    await init_db()
    await recover_stale("cli", all_in_flight=True)
    while await pending_count():
        sid = await claim_next("cli")
        if sid is None:
            break
        print(f"ingesting {sid} ...", flush=True)
        await ingest_source(sid)
    print("queue empty")


async def _reprocess(source_id: str | None, quarantined: bool) -> None:
    """Queue new versions of sources (only touches the database, so it is safe while the API runs)."""
    from sqlalchemy import select

    from groundwork import services
    from groundwork.db import Source, SourceStatus, init_db, session

    await init_db()
    async with session() as db:
        q = select(Source).where(Source.status == SourceStatus.ready.value)
        rows = (await db.execute(q)).scalars().all()
    targets = [r for r in rows if (source_id and r.id == source_id) or (quarantined and r.quarantined)]
    for r in targets:
        src = await services.reprocess_source(r.id)
        print(f"queued {src.title[:60]!r} as v{src.version}")
    if not targets:
        print("nothing to reprocess")


def main() -> None:
    ap = argparse.ArgumentParser(prog="groundwork")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("serve", help="run the API (with an embedded ingestion worker by default)")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--reload", action="store_true")
    sub.add_parser("worker", help="run a standalone ingestion worker (scale these horizontally)")
    p = sub.add_parser("seed", help="create the demo notebook from data/corpus.yaml")
    p.add_argument("--all", action="store_true", help="include non-seed papers (e.g. Mamba)")
    p.add_argument("--process", action="store_true", help="ingest now, in this process")
    p = sub.add_parser("add", help="add a source to a notebook")
    p.add_argument("--notebook", required=True)
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--file")
    g.add_argument("--arxiv")
    p.add_argument("--title")
    p.add_argument("--process", action="store_true")
    sub.add_parser("process", help="drain the ingestion queue and exit")
    p = sub.add_parser("drift", help="Evidently drift report: recent questions vs a reference window")
    p.add_argument("--current-days", type=int, default=7)
    p.add_argument("--reference-days", type=int, default=30)
    p.add_argument("--min-rows", type=int, default=30)
    p = sub.add_parser("migrate", help="copy a dev install (SQLite + embedded Qdrant + files) into the server stack")
    p.add_argument("--from", dest="src", required=True, help="the dev data folder, e.g. /import")
    p.add_argument("--force", action="store_true", help="add to a target that already has notebooks")
    p = sub.add_parser("eval", help="offline evals over the golden set (stop the API first: embedded Qdrant)")
    p.add_argument("kind", choices=["validate", "retrieval", "e2e", "judge", "global", "journeys", "lifecycle",
                                    "report", "guards", "followups"])
    p.add_argument("--configs", help="comma-separated config names (default: all for retrieval)")
    p.add_argument("--limit", type=int, help="only the first N questions (smoke test)")
    p.add_argument("--judge-inline", action="store_true",
                   help="judge while generating (needs RAM for both models; default: run `eval judge` after)")
    p.add_argument("--resume", help="e2e: continue this RUN_ID, skipping configs already complete")
    p.add_argument("--dataset", default="golden_v1",
                    help="question set: golden_v1 (61), golden_small_v1 (24, frozen subset), user_v1")
    p = sub.add_parser("graph", help="GraphRAG index: extract entities/relations, build graph, summarise communities")
    p.add_argument("action", choices=["build"])
    p.add_argument("--limit", type=int, help="only extract N more chunks (smoke test)")
    p = sub.add_parser("reprocess", help="re-ingest sources as a new version (old version keeps serving)")
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--source")
    g.add_argument("--quarantined", action="store_true", help="every ready source with quarantined chunks")
    args = ap.parse_args()

    s = get_settings()
    configure_logging(s.log_level, s.log_json)
    if args.cmd == "serve":
        import uvicorn

        uvicorn.run("groundwork.api.app:app", host=args.host, port=args.port, reload=args.reload,
                    log_config=None)
    elif args.cmd == "worker":
        from groundwork.db import init_db
        from groundwork.ingest.worker import run_worker

        async def _w():
            await init_db()
            if s.worker_metrics_port:  # a standalone worker has no API, so it serves /metrics itself
                from prometheus_client import start_http_server

                start_http_server(s.worker_metrics_port)
            await run_worker(embedded=False)

        asyncio.run(_w())
    elif args.cmd == "drift":
        import json as _json

        from groundwork.db import init_db
        from groundwork.drift import run as drift

        async def _d():
            await init_db()
            return await drift(args.current_days, args.reference_days, args.min_rows)

        print(_json.dumps(asyncio.run(_d()), indent=1))
    elif args.cmd == "migrate":
        from groundwork.migrate import run as migrate

        asyncio.run(migrate(args.src, args.force))
    elif args.cmd == "seed":
        asyncio.run(_seed(args.all, args.process))
    elif args.cmd == "add":
        if args.arxiv and not re.match(r"^\d{4}\.\d{4,5}(v\d+)?$", args.arxiv):
            ap.error("invalid arXiv id")
        asyncio.run(_add(args.notebook, args.file, args.arxiv, args.title, args.process))
    elif args.cmd == "process":
        asyncio.run(_process())
    elif args.cmd == "eval":
        from groundwork.evals import runner, validate

        if args.kind == "validate":
            raise SystemExit(validate.main(args.dataset))
        if args.kind == "retrieval":
            runner.main_retrieval(args.configs, args.limit, args.dataset)
        elif args.kind == "journeys":  # needs the API running; uses --configs as the list of parts
            from groundwork.evals import journeys

            journeys.main(args.configs)
        elif args.kind == "lifecycle":
            from groundwork.evals import lifecycle

            lifecycle.main()
        elif args.kind == "report":
            from groundwork.evals import report

            report.main(args.configs)  # --configs RUN_ID (optional)
        elif args.kind == "followups":  # condenser only; --configs dev|test
            from groundwork.evals import followups

            followups.main(args.configs)
        elif args.kind == "guards":  # input-guard calibration (needs Ollama with llama-guard3:1b)
            from groundwork.evals import guards

            guards.main(args.configs)  # --configs verify: end-to-end check of the configured guards
        elif args.kind == "global":
            from groundwork.evals import global_eval

            global_eval.main(args.limit)
        elif args.kind == "judge":  # --configs RUN_ID
            runner.main_judge(args.configs)
        else:
            runner.main_e2e(args.configs, args.limit, args.judge_inline, args.resume, args.dataset)
    elif args.cmd == "graph":
        from groundwork import graphrag

        graphrag.main_build(args.limit)
    elif args.cmd == "reprocess":
        asyncio.run(_reprocess(args.source, args.quarantined))


if __name__ == "__main__":
    main()
