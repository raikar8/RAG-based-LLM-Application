"""Drift detection on the live query log (Evidently).

Offline evals measure the system on questions we wrote. In production the questions change: users ask
about new topics, phrase things differently, or a new source shifts what retrieval returns. This job
compares a **reference window** of logged questions with the **current window** and reports, per signal,
whether its distribution moved:

* question length (words)              -> are users asking differently?
* top / mean reranker score            -> is retrieval finding relevant passages as often?
* grounding score (HHEM)               -> are answers as well supported?
* retrieval attempts, candidates found -> is the corrective loop working harder?
* latency                              -> is the system slower?
* outcome, route (categorical)         -> more abstentions? more chit-chat?

Numerical signals use a Kolmogorov-Smirnov test, categorical ones a Z-test (Evidently's defaults for
small samples). A signal "drifted" when p < 0.05. ``share_drifted`` (drifted / all) is exported to
Prometheus by the API (gauge ``rag_drift_score``) and alerted on in deploy/prometheus/alerts.yml.

    groundwork drift                         # last 7 days vs the 30 days before
    groundwork drift --current-days 1 --reference-days 7

Too few questions in either window gives status "insufficient_data" instead of a meaningless test.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import select

from groundwork.config import get_settings
from groundwork.db import QueryLog, session
from groundwork.logging import get_logger

log = get_logger(__name__)
NUMERICAL = ["question_words", "top_rerank_score", "mean_rerank_score", "grounding_score",
             "retrieval_attempts", "n_candidates", "latency_ms"]
CATEGORICAL = ["outcome", "route"]


def drift_dir() -> Path:
    d = get_settings().data_dir / "drift"
    d.mkdir(parents=True, exist_ok=True)
    return d


async def _load(since: datetime, until: datetime):
    import pandas as pd

    async with session() as db:
        rows = (await db.execute(
            select(QueryLog).where(QueryLog.created_at >= since, QueryLog.created_at < until,
                                   # Failed/abandoned requests have no retrieval signals: they are tracked
                                   # by the error alert, not by distribution drift.
                                   QueryLog.outcome.notin_(["error", "cancelled"]))
        )).scalars().all()
    return pd.DataFrame([{
        "question_words": len(r.question.split()),
        "top_rerank_score": r.top_rerank_score, "mean_rerank_score": r.mean_rerank_score,
        "grounding_score": r.grounding_score, "retrieval_attempts": r.retrieval_attempts,
        "n_candidates": r.n_candidates, "latency_ms": r.latency_ms,
        "outcome": r.outcome or "none", "route": r.route or "none",
    } for r in rows], columns=NUMERICAL + CATEGORICAL)


def _summarize(snapshot_dict: dict, n_ref: int, n_cur: int, windows: dict) -> dict[str, Any]:
    out: dict[str, Any] = {"created_at": datetime.now(UTC).isoformat(), "status": "ok",
                           "n_reference": n_ref, "n_current": n_cur, "windows": windows, "columns": {}}
    for m in snapshot_dict["metrics"]:
        cfg = m.get("config", {})
        if cfg.get("type", "").endswith("DriftedColumnsCount"):
            out["drifted_count"], out["share_drifted"] = int(m["value"]["count"]), float(m["value"]["share"])
        elif cfg.get("type", "").endswith("ValueDrift"):
            p = float(m["value"])
            out["columns"][cfg["column"]] = {"method": cfg.get("method"), "p_value": p,
                                             "drifted": p < float(cfg.get("threshold", 0.05))}
    return out


async def run(current_days: int = 7, reference_days: int = 30, min_rows: int = 30) -> dict[str, Any]:
    from evidently import DataDefinition, Dataset, Report
    from evidently.presets import DataDriftPreset

    now = datetime.now(UTC)
    cur_start = now - timedelta(days=current_days)
    ref_start = cur_start - timedelta(days=reference_days)
    windows = {"reference": [ref_start.isoformat(), cur_start.isoformat()],
               "current": [cur_start.isoformat(), now.isoformat()]}
    ref, cur = await _load(ref_start, cur_start), await _load(cur_start, now)
    if len(ref) < min_rows or len(cur) < min_rows:
        summary = {"created_at": now.isoformat(), "status": "insufficient_data", "n_reference": len(ref),
                   "n_current": len(cur), "min_rows": min_rows, "windows": windows}
    else:
        # A column that is empty in a window (e.g. grounding never computed) cannot be tested.
        num = [c for c in NUMERICAL if ref[c].notna().any() and cur[c].notna().any()]
        dd = DataDefinition(numerical_columns=num, categorical_columns=CATEGORICAL)
        snap = Report([DataDriftPreset(columns=num + CATEGORICAL)]).run(
            Dataset.from_pandas(cur[num + CATEGORICAL], data_definition=dd),
            Dataset.from_pandas(ref[num + CATEGORICAL], data_definition=dd))
        stamp = now.strftime("%Y%m%d-%H%M%S")
        snap.save_html(str(drift_dir() / f"drift-{stamp}.html"))
        summary = _summarize(snap.dict(), len(ref), len(cur), windows)
        summary["report"] = f"drift-{stamp}.html"
    (drift_dir() / "latest.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    log.info("drift.done", status=summary["status"], share=summary.get("share_drifted"),
             n_ref=summary["n_reference"], n_cur=summary["n_current"])
    return summary


def latest() -> dict[str, Any] | None:
    f = drift_dir() / "latest.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else None


def export_gauges() -> None:
    """Copy the latest summary into Prometheus gauges (called periodically by the API)."""
    from groundwork.observability.metrics import DRIFT_SCORE

    s = latest()
    if not s or s.get("status") != "ok":
        return
    DRIFT_SCORE.labels(signal="share_drifted").set(s.get("share_drifted", 0.0))
    for col, r in s.get("columns", {}).items():
        DRIFT_SCORE.labels(signal=f"p_value:{col}").set(r["p_value"])
