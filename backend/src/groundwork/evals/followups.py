"""Follow-up condensing (experiment E10): does the condenser keep the topic and drop the old question?

Scores only the standalone question the condenser writes, deterministically (see followups_v1.yaml), so
the condenser can be changed and re-measured in a few minutes. dev = scripted conversations; test = the
12 journeys_v1 follow-ups with the real assistant answers of run journeys-20261225-070427 as history.

Usage:  groundwork eval followups            (dev and test)
        groundwork eval followups --configs dev
"""

from __future__ import annotations

import asyncio
import json
import time
from datetime import UTC, datetime
from typing import Any

import yaml

from groundwork.evals.dataset import DATASETS, norm
from groundwork.evals.runner import RUNS_DIR

JOURNEYS_RUN = "journeys-20261225-070427"


def check(standalone: str, must: list[list[str]], must_not: list[str] | None = None) -> dict[str, Any]:
    t = norm(standalone)
    missing = [g for g in must if not any(norm(a) in t for a in g)]
    leaked = [x for x in (must_not or []) if norm(x) in t]
    return {"ok": not missing and not leaked, "missing": missing, "leaked": leaked}


def dev_cases(spec: dict) -> list[dict]:
    cases = []
    for conv in spec["dev"]:
        history: list[dict] = []
        for i, turn in enumerate(conv["turns"], 1):
            if "must" in turn:
                cases.append({"id": f"{conv['id']}#{i}", "question": turn["user"], "history": list(history),
                              "must": turn["must"], "must_not": turn.get("must_not", [])})
            history.append({"role": "user", "content": turn["user"]})
            if turn.get("assistant"):
                history.append({"role": "assistant", "content": turn["assistant"]})
    return cases


def test_cases(spec: dict) -> list[dict]:
    rows = json.loads((RUNS_DIR / f"{JOURNEYS_RUN}.json").read_text(encoding="utf-8"))
    rows = rows["parts"]["conversations"]["rows"]
    by_conv: dict[str, list[dict]] = {}
    for r in rows:
        by_conv.setdefault(r["conversation"], []).append(r)
    cases = []
    for rid, crit in spec["test"].items():
        conv, turn = rid.split("#")
        prior = [r for r in by_conv[conv] if int(r["turn"]) < int(turn)]
        history = []
        for r in prior:
            history += [{"role": "user", "content": r["question"]}, {"role": "assistant", "content": r["answer"]}]
        q = next(r["question"] for r in by_conv[conv] if str(r["turn"]) == turn)
        cases.append({"id": rid, "question": q, "history": history, "must": crit["must"],
                      "must_not": crit.get("must_not", [])})
    return cases


async def run(split: str) -> dict:
    from groundwork.harness.nodes import condense_question

    spec = yaml.safe_load((DATASETS / "followups_v1.yaml").read_text(encoding="utf-8"))
    cases = dev_cases(spec) if split == "dev" else test_cases(spec)
    out = []
    for c in cases:
        t0 = time.perf_counter()
        standalone, ok = await condense_question(c["question"], c["history"])
        res = check(standalone, c["must"], c["must_not"])
        out.append({"id": c["id"], "question": c["question"], "standalone": standalone, "llm_ok": ok,
                    "ms": round((time.perf_counter() - t0) * 1000), **res})
        flag = "ok  " if res["ok"] else "FAIL"
        print(f"{flag} {c['id']:<22} {c['question'][:40]!r:<44} -> {standalone[:100]!r}")
    n_ok = sum(r["ok"] for r in out)
    print(f"{split}: {n_ok}/{len(out)} standalone questions correct")
    return {"split": split, "n": len(out), "ok": n_ok, "items": out}


async def _run_all(splits: list[str]) -> dict:
    return {s: await run(s) for s in splits}


def main(parts: str | None = None) -> None:
    splits = [p.strip() for p in (parts or "dev,test").split(",")]
    result = {"run_id": f"followups-{datetime.now(UTC):%Y%m%d-%H%M%S}", "kind": "followups",
              "splits": asyncio.run(_run_all(splits))}
    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    path = RUNS_DIR / f"{result['run_id']}.json"
    path.write_text(json.dumps(result, indent=1), encoding="utf-8")
    print("saved", path)
