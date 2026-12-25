"""The add-a-source journey, end to end through the API: before, during, after, and removal.

    groundwork eval lifecycle        (API must be running; run it last: it changes the index)

A user's notebook changes. What they should experience:

  before   Questions about a paper that isn't in the notebook are declined.
  during   While the new paper is being parsed and indexed, chat keeps working (old version serves).
  after    The same questions are answered, citing the new paper; the time from upload to
           "searchable" is measured; old questions still get the same quality (no regression).
  removed  After the user deletes the paper, its questions are declined again: nothing lingers in
           the index, which is also the right-to-erasure requirement for private data.

The held-back paper is Mamba (arXiv 2312.00752). Expected facts are checked against the paper's
parsed text *after* ingestion; a fact that isn't in the text marks the question invalid, not wrong.
"""

from __future__ import annotations

import asyncio
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from groundwork.config import get_settings
from groundwork.evals import metrics as M
from groundwork.evals.dataset import is_abstention, load, norm
from groundwork.evals.journeys import Client, grade
from groundwork.evals.runner import default_notebook, environment, save
from groundwork.logging import get_logger

log = get_logger(__name__)
ARXIV = "2312.00752"
NEW_QUESTIONS = [  # (question, key-fact groups)
    ("How does Mamba's selection mechanism make state space models input-dependent?",
     [["functions of the input", "function of the input", "input-dependent", "depend on the input"]]),
    ("How much higher inference throughput does Mamba claim compared with Transformers?",
     [["5×", "5x", "five times"]]),
    ("Does the Mamba architecture use attention or MLP blocks?",
     [["without attention", "no attention", "does not use attention", "doesn't use attention",
       "without any attention"]]),
    ("Which Mamba model size matches Transformers twice its size?", [["3b"]]),
]
REGRESSION = 12  # golden questions re-asked before and after


async def _wait_ready(cl: Client, source_id: str, timeout_s: int = 5400) -> dict[str, Any]:
    t0, last = time.perf_counter(), ""
    while time.perf_counter() - t0 < timeout_s:
        r = await cl.http.get(f"/api/sources/{source_id}")
        s = r.json()
        if s["status"] != last:
            log.info("lifecycle.status", status=s["status"], seconds=round(time.perf_counter() - t0))
            last = s["status"]
        if s["active_version"] > 0 and s["status"] in ("ready", "failed"):
            return {**s, "seconds_to_ready": round(time.perf_counter() - t0, 1)}
        if s["status"] == "failed":
            return {**s, "seconds_to_ready": None}
        await asyncio.sleep(10)
    return {"status": "timeout", "seconds_to_ready": None}


async def _ask_all(cl: Client, qs: list[tuple[str, dict]], source_ids: list[str] | None = None) -> list[dict]:
    out = []
    for q, expect in qs:
        res = await cl.ask(await cl.new_conversation(), q, source_ids)
        out.append({"question": q, "answer": res.get("answer", "")[:1200], "latency_ms": res["client_latency_ms"],
                    "index_version": res.get("index_version"), "error": res.get("error"),
                    "cited_sources": sorted({c.get("source_id") for c in res.get("citations") or []}),
                    **await grade(q, expect, res)})
    return out


async def run() -> Path:
    nb = await default_notebook()
    cl = Client(nb)
    try:
        a2s = await cl.sources()
        if ARXIV in a2s:
            raise SystemExit(f"{ARXIV} is already in the notebook; remove it first so 'before' is meaningful")
        gold = [i for i in load("golden_v1") if i.answerable][:REGRESSION]
        regress = [(i.question, {"base": i.id}) for i in gold]
        new_abstain = [(q, {"abstain": True}) for q, _ in NEW_QUESTIONS]
        exp: dict[str, Any] = {
            "run_id": f"lifecycle-{datetime.now(UTC):%Y%m%d-%H%M%S}", "kind": "lifecycle",
            "name": "Add a source, use it, remove it (through the API)", "created_at": datetime.now(UTC).isoformat(),
            "notebook_id": nb, "environment": environment(), "source": ARXIV, "phases": {},
        }
        log.info("lifecycle.phase", phase="before")
        exp["phases"]["before"] = {"new": await _ask_all(cl, new_abstain), "regression": await _ask_all(cl, regress)}
        save(exp)

        pdf = get_settings().data_dir.parent / "raw" / f"{ARXIV}.pdf"
        if not pdf.exists():
            pdf = Path(__file__).resolve().parents[4] / "data" / "raw" / f"{ARXIV}.pdf"
        r = await cl.http.post(f"/api/notebooks/{nb}/sources", files={"file": (pdf.name, pdf.read_bytes(),
                                                                               "application/pdf")})
        r.raise_for_status()
        sid = r.json()["source"]["id"]
        log.info("lifecycle.phase", phase="during", source_id=sid)
        # The user keeps chatting while the paper is processed: old sources must still answer.
        during = await _ask_all(cl, regress[:2])
        ready = await _wait_ready(cl, sid)
        exp["phases"]["during"] = {"answers_while_ingesting": during, "ingest": ready}
        save(exp)

        log.info("lifecycle.phase", phase="after")
        from groundwork.evals.validate import source_texts

        text = source_texts().get(ARXIV, "")
        valid = [(q, g) for q, g in NEW_QUESTIONS if all(any(norm(a) in text for a in grp) for grp in g)]
        valid_qs = {q for q, _ in valid}
        exp["invalid_questions"] = [q for q, _ in NEW_QUESTIONS if q not in valid_qs]
        after_new = await _ask_all(cl, [(q, {"must_include": g}) for q, g in valid])
        for row in after_new:
            row["cites_new_source"] = sid in row["cited_sources"]
        exp["phases"]["after"] = {"new": after_new, "regression": await _ask_all(cl, regress)}
        save(exp)

        log.info("lifecycle.phase", phase="removed")
        await cl.http.delete(f"/api/sources/{sid}")
        exp["phases"]["removed"] = {"new": await _ask_all(cl, new_abstain)}

        summarize(exp)
        exp["n"] = len(NEW_QUESTIONS) * 3 + REGRESSION * 2 + len(during)
        return save(exp)
    finally:
        await cl.close()


def summarize(exp: dict) -> None:
    """Compute the lifecycle summary from the phase rows (rerun after the judge pass)."""
    ph = exp["phases"]
    b, a = ph["before"]["regression"], ph["after"]["regression"]
    during = ph["during"]["answers_while_ingesting"]
    exp["summary"] = {
        "before_new_declined": M.summarize_rate([r["correct"] for r in ph["before"]["new"]]),
        "after_new_correct": M.summarize_rate([r["correct"] for r in ph["after"]["new"]]),
        "after_new_cites_source": M.summarize_rate([r["cites_new_source"] for r in ph["after"]["new"]]),
        "removed_new_declined": M.summarize_rate([r["correct"] for r in ph["removed"]["new"]]),
        "regression_before": M.summarize_rate([r["correct"] for r in b]),
        "regression_after": M.summarize_rate([r["correct"] for r in a]),
        "regression_mcnemar": M.mcnemar_exact([r["correct"] for r in b], [r["correct"] for r in a]),
        "answered_while_ingesting": sum(not is_abstention(r["answer"], r.get("outcome", "")) and not r["error"]
                                        for r in during),
        "seconds_to_searchable": ph["during"]["ingest"].get("seconds_to_ready"),
        "index_version_changed": {r["index_version"] for r in b} != {r["index_version"] for r in a},
    }


def main() -> None:
    print(asyncio.run(run()))
