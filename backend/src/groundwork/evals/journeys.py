"""Real-user validation: drive the running API exactly as the web UI does.

    groundwork eval journeys [--configs phrasing,conversations,scoping,load]   (API must be running)

Benchmark-style evals call the harness in-process with clean questions. Real users differ, so this
suite goes through the HTTP API: it creates conversations, streams answers over Server-Sent Events,
measures time-to-first-token from the client's side, relies on server-side chat history, and ticks
sources the way the UI's checkboxes do. Parts:

  phrasing       user_v1: every answerable golden question re-asked the way a user types it
                 (casual, vague, typos, terse, task-framed); one fresh conversation per question.
                 Paired with the golden "full" run by base id to measure the robustness gap.
  conversations  scripted multi-turn chats whose follow-ups only make sense with the history.
  scoping        only some sources ticked; every citation must come from a ticked source.
  load           1, 2 and 4 concurrent users; latency, TTFT, errors and throughput per level.

The add-a-source journey (Mamba) changes the index every other eval depends on, so it is separate:
see ``lifecycle.py``.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import yaml

from groundwork.evals import metrics as M
from groundwork.evals.dataset import DATASETS, is_abstention, keyfact_correct, load, norm
from groundwork.evals.runner import RUNS_DIR, default_notebook, environment, judge, save
from groundwork.logging import get_logger

log = get_logger(__name__)
API = os.environ.get("GW_API", "http://127.0.0.1:8010")
PRESET = "full"  # what the UI sends by default


# ----------------------------------------------------------------------------- API client
class Client:
    def __init__(self, nb: str):
        self.nb = nb
        self.http = httpx.AsyncClient(base_url=API, timeout=httpx.Timeout(900, connect=10))

    async def sources(self) -> dict[str, str]:
        """arXiv id (filename stem) -> source id, for sources that are searchable."""
        r = await self.http.get(f"/api/notebooks/{self.nb}/sources")
        r.raise_for_status()
        return {s["filename"].rsplit(".", 1)[0]: s["id"] for s in r.json() if s["active_version"] > 0}

    async def new_conversation(self) -> str:
        r = await self.http.post(f"/api/notebooks/{self.nb}/conversations")
        r.raise_for_status()
        return r.json()["id"]

    async def ask(self, convo: str, question: str, source_ids: list[str] | None = None) -> dict[str, Any]:
        """POST the question and read the SSE stream like the browser does."""
        from groundwork.evals.memguard import wait_for_memory

        await wait_for_memory(f"ask:{question[:30]}")
        t0 = time.perf_counter()
        ttft = None
        final: dict[str, Any] | None = None
        error = None
        event = "message"
        body = {"question": question, "source_ids": source_ids, "preset": PRESET}
        try:
            async with self.http.stream("POST", f"/api/conversations/{convo}/ask", json=body,
                                        headers={"Accept": "text/event-stream"}) as r:
                r.raise_for_status()
                async for line in r.aiter_lines():
                    if line.startswith("event:"):
                        event = line[6:].strip()
                    elif line.startswith("data:"):
                        if event == "token" and ttft is None:
                            ttft = (time.perf_counter() - t0) * 1000
                        elif event == "final":
                            final = json.loads(line[5:].strip())
                        elif event == "error":
                            error = json.loads(line[5:].strip()).get("message")
        except httpx.HTTPError as e:
            error = f"{type(e).__name__}: {e}"
        out = final or {"answer": "", "outcome": "error", "citations": []}
        return {**out, "client_latency_ms": (time.perf_counter() - t0) * 1000, "client_ttft_ms": ttft,
                "error": error}

    async def close(self) -> None:
        await self.http.aclose()


# ----------------------------------------------------------------------------- grading
GOLD = {i.id: i for i in load("golden_v1")}


async def grade(question: str, expect: dict, res: dict) -> dict[str, Any]:
    ans, outcome = res.get("answer", ""), res.get("outcome", "")
    abst = is_abstention(ans, outcome)
    row: dict[str, Any] = {"abstained": abst, "outcome": outcome}
    if expect.get("abstain"):
        row["correct"] = abst
    elif expect.get("answer"):
        row["correct"] = not abst and not res.get("error")
    else:
        gold = GOLD[expect["base"]] if "base" in expect else None
        groups = gold.must_include if gold else expect["must_include"]
        row["keyfact_correct"] = (not abst) and keyfact_correct(ans, groups)
        row["correct"] = row["keyfact_correct"]
        if gold and not abst:
            # Judged later by ``judge_run`` (separate pass), so the judge model is never loaded next to
            # the generator the API is using: on a small machine that combination runs out of memory.
            row["needs_judge"] = {"question": question, "base": gold.id, "answer": ans}
    g = res.get("grounding") or {}
    row["grounding_min"] = g.get("score_min")
    return row


def _row(res: dict) -> dict[str, Any]:
    return {"answer": res.get("answer", "")[:1500], "latency_ms": res["client_latency_ms"],
            "ttft_ms": res["client_ttft_ms"], "error": res.get("error"),
            "standalone_question": res.get("standalone_question"),
            "cited_sources": sorted({c.get("source_id") for c in res.get("citations") or [] if c.get("source_id")})}


# ----------------------------------------------------------------------------- parts
async def run_phrasing(cl: Client) -> dict[str, Any]:
    items = [i for i in load("user_v1")]
    rows = []
    for n, it in enumerate(items, 1):
        res = await cl.ask(await cl.new_conversation(), it.question)
        exp = {"abstain": True} if not it.answerable else {"base": it.base}
        rows.append({"id": it.id, "base": it.base, "category": it.category, "style": it.style,
                     "question": it.question, **_row(res), **await grade(it.question, exp, res)})
        log.info("journeys.phrasing", done=n, of=len(items))
    return {"rows": rows, **_summ(rows), "by_style": _by(rows, "style"), "paired": _pair_with_golden(rows)}


async def run_conversations(cl: Client, spec: list[dict]) -> dict[str, Any]:
    rows = []
    for c in spec:
        convo = await cl.new_conversation()
        for t, turn in enumerate(c["turns"], 1):
            res = await cl.ask(convo, turn["user"])
            rows.append({"id": f"{c['id']}#{t}", "conversation": c["id"], "turn": t, "question": turn["user"],
                         "follow_up": t > 1, **_row(res), **await grade(turn["user"], turn["expect"], res)})
        log.info("journeys.conversation", id=c["id"])
    first, later = [r for r in rows if not r["follow_up"]], [r for r in rows if r["follow_up"]]
    convs = {c["id"]: all(r["correct"] for r in rows if r["conversation"] == c["id"]) for c in spec}
    return {"rows": rows, **_summ(rows), "first_turn": _summ(first), "follow_ups": _summ(later),
            "conversations_fully_correct": sum(convs.values()), "conversations": len(convs)}


async def run_scoping(cl: Client, spec: list[dict], a2s: dict[str, str]) -> dict[str, Any]:
    rows = []
    for s in spec:
        sel = [a2s[a] for a in s["select"]]
        res = await cl.ask(await cl.new_conversation(), s["user"], sel)
        row = {"id": s["id"], "question": s["user"], "selected": s["select"], **_row(res),
               **await grade(s["user"], s["expect"], res)}
        row["scope_respected"] = set(row["cited_sources"]) <= set(sel)
        rows.append(row)
    return {"rows": rows, **_summ(rows),
            "scope_respected": M.summarize_rate([r["scope_respected"] for r in rows])}


async def run_load(nb: str, spec: dict) -> dict[str, Any]:
    qs = [i.question for i in load(spec["dataset"]) if i.answerable][: spec["questions_per_level"]]
    levels = {}
    for c in spec["concurrency"]:
        queue: asyncio.Queue = asyncio.Queue()
        for q in qs:
            queue.put_nowait(q)
        results: list[dict] = []

        async def user(cl: Client, queue: asyncio.Queue, results: list[dict]):
            while not queue.empty():
                q = queue.get_nowait()
                results.append(await cl.ask(await cl.new_conversation(), q))

        clients = [Client(nb) for _ in range(c)]
        t0 = time.perf_counter()
        await asyncio.gather(*(user(x, queue, results) for x in clients))
        wall = time.perf_counter() - t0
        for x in clients:
            await x.close()
        lat = [r["client_latency_ms"] for r in results if not r.get("error")]
        ttft = [r["client_ttft_ms"] for r in results if r.get("client_ttft_ms") and not r.get("error")]
        levels[str(c)] = {
            "users": c, "requests": len(results), "errors": sum(bool(r.get("error")) for r in results),
            "latency_p50_ms": M.percentile(lat, 50), "latency_p95_ms": M.percentile(lat, 95),
            "ttft_p50_ms": M.percentile(ttft, 50), "ttft_p95_ms": M.percentile(ttft, 95),
            "wall_s": round(wall, 1), "throughput_per_min": round(len(results) / wall * 60, 2),
        }
        log.info("journeys.load", **levels[str(c)])
    return {"levels": levels, "questions": qs}


# ----------------------------------------------------------------------------- summaries
def _summ(rows: list[dict]) -> dict[str, Any]:
    lat = [r["latency_ms"] for r in rows if r.get("latency_ms") and not r.get("error")]
    ttft = [r["ttft_ms"] for r in rows if r.get("ttft_ms")]
    return {"n": len(rows), "correct": M.summarize_rate([bool(r["correct"]) for r in rows]),
            "errors": sum(bool(r.get("error")) for r in rows),
            "latency_p50_ms": M.percentile(lat, 50), "latency_p95_ms": M.percentile(lat, 95),
            "ttft_p50_ms": M.percentile(ttft, 50)}


def _by(rows: list[dict], key: str) -> dict[str, Any]:
    tags = sorted({t for r in rows for t in r[key]})
    return {t: M.summarize_rate([bool(r["correct"]) for r in rows if t in r[key]]) for t in tags}


def _pair_with_golden(rows: list[dict]) -> dict[str, Any] | None:
    """Same question, canonical vs user phrasing, same production config: the robustness gap."""
    runs = sorted(RUNS_DIR.glob("e2e-*.json"), key=lambda p: p.stat().st_mtime)
    for p in reversed(runs):
        d = json.loads(p.read_text(encoding="utf-8"))
        if PRESET in d.get("items", {}) and len(d["items"][PRESET]) >= 40:
            golden = {r["id"]: r for r in d["items"][PRESET]}
            pairs = [(bool(golden[r["base"]].get("correct")), bool(r["correct"])) for r in rows
                     if r["base"] in golden and "correct" in golden[r["base"]]]
            if not pairs:
                return None
            a, b = [x for x, _ in pairs], [y for _, y in pairs]
            diff = M.paired_bootstrap([float(x) for x in a], [float(y) for y in b])
            return {"golden_run": d["run_id"], "n": len(pairs), "canonical": M.summarize_rate(a),
                    "user": M.summarize_rate(b), "diff": diff, "mcnemar": M.mcnemar_exact(a, b)}
    return None


def summarize_parts(exp: dict) -> None:
    """(Re)compute every part's summary from its rows; used after the judge pass changes verdicts."""
    parts = exp.get("parts", {})
    if "phrasing" in parts:
        rows = parts["phrasing"]["rows"]
        parts["phrasing"].update(_summ(rows), by_style=_by(rows, "style"), paired=_pair_with_golden(rows))
    if "conversations" in parts:
        rows = parts["conversations"]["rows"]
        convs: dict[str, bool] = {}
        for r in rows:
            convs[r["conversation"]] = convs.get(r["conversation"], True) and bool(r["correct"])
        parts["conversations"].update(
            _summ(rows), first_turn=_summ([r for r in rows if not r["follow_up"]]),
            follow_ups=_summ([r for r in rows if r["follow_up"]]),
            conversations_fully_correct=sum(convs.values()), conversations=len(convs))
    if "scoping" in parts:
        rows = parts["scoping"]["rows"]
        parts["scoping"].update(_summ(rows), scope_respected=M.summarize_rate([r["scope_respected"] for r in rows]))


def _walk_rows(node: Any):
    if isinstance(node, dict):
        if "needs_judge" in node:
            yield node
        for v in node.values():
            yield from _walk_rows(v)
    elif isinstance(node, list):
        for v in node:
            yield from _walk_rows(v)


async def judge_run(exp: dict) -> dict:
    """Second pass for journeys and lifecycle runs: judge every row waiting for a verdict."""
    rows = list(_walk_rows(exp))
    log.info("journeys.judge", todo=len(rows))
    for r in rows:
        nj = r.pop("needs_judge")
        r["judge_correct"], r["judge_reason"] = await judge(nj["question"], GOLD[nj["base"]].answer, nj["answer"])
        if r["judge_correct"] is not None:
            r["correct"] = r["judge_correct"]
    exp["judged_at"] = datetime.now(UTC).isoformat()
    if exp["kind"] == "journeys":
        summarize_parts(exp)
    else:
        from groundwork.evals.lifecycle import summarize

        summarize(exp)
    return exp


def validate(spec: dict) -> list[str]:
    """Every expected fact must be present in its source's text; every base id must exist."""
    from groundwork.evals.validate import source_texts

    texts, problems = source_texts(), []
    turns = [t for c in spec["conversations"] for t in c["turns"]] + [
        {"user": s["user"], "expect": s["expect"]} for s in spec["scoping"]]
    for t in turns:
        e = t["expect"]
        if "base" in e and e["base"] not in GOLD:
            problems.append(f"unknown base {e['base']!r}")
        for g in e.get("must_include", []):
            if not any(norm(alt) in texts.get(src, "") for alt in g for src in e.get("sources", [])):
                problems.append(f"{t['user'][:50]!r}: none of {g} in {e.get('sources')}")
    return problems


async def run(parts: list[str]) -> Path:
    spec = yaml.safe_load((DATASETS / "journeys_v1.yaml").read_text(encoding="utf-8"))
    problems = validate(spec)
    if problems:
        raise SystemExit("journey spec problems:\n  " + "\n  ".join(problems))
    nb = await default_notebook()
    cl = Client(nb)
    a2s = await cl.sources()
    exp: dict[str, Any] = {
        "run_id": f"journeys-{datetime.now(UTC):%Y%m%d-%H%M%S}", "kind": "journeys",
        "name": "Real-user journeys through the HTTP API", "created_at": datetime.now(UTC).isoformat(),
        "dataset": "journeys_v1 + user_v1", "notebook_id": nb, "api": API, "preset": PRESET,
        "environment": environment(), "parts": {},
    }
    steps = {
        "phrasing": lambda: run_phrasing(cl),
        "conversations": lambda: run_conversations(cl, spec["conversations"]),
        "scoping": lambda: run_scoping(cl, spec["scoping"], a2s),
        "load": lambda: run_load(nb, spec["load"]),
    }
    try:
        for p in parts:
            log.info("journeys.part", part=p)
            exp["parts"][p] = await steps[p]()
            exp["n"] = sum(v.get("n", 0) for v in exp["parts"].values())
            save(exp)  # checkpoint after each part
    finally:
        await cl.close()
    return save(exp)


def main(parts: str | None = None) -> None:
    print(asyncio.run(run(parts.split(",") if parts else ["phrasing", "conversations", "scoping", "load"])))
