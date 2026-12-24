"""Prompt A/B experiment on fixed evidence.

Retrieval is run once (exactly as the harness does it: hybrid search -> rerank -> relevance gate ->
token budget), then every prompt variant is asked to answer from the *same* passages, several times.
This isolates the generation step: if the evidence is identical and only the prompt changes, any
difference in abstention or correctness is the prompt's doing.

Embedded Qdrant allows one process, so stop the API first (or point GW_QDRANT_URL at a server).

    python scripts/prompt_experiment.py --notebook <id> --question "..." --expect 4000 --runs 3
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import time
from pathlib import Path

from langchain_core.messages import HumanMessage, SystemMessage

from groundwork.config import get_settings
from groundwork.harness import prompts as P
from groundwork.harness.config import preset
from groundwork.llm import chat_model
from groundwork.retrieval.embeddings import dense_embedder, sparse_embedder
from groundwork.retrieval.rerank import get_reranker
from groundwork.retrieval.store import get_store

# Variant system prompts. "current" is whatever ships in prompts.py right now.
IDENTIFY_RULE = (
    "\n6. Use each passage's title and section to work out which paper or part of a paper the question "
    "refers to, including common names (for example, the paper that introduced a model). Matching the "
    "question to a passage this way is not outside knowledge."
)
PARTIAL_RULE = (
    "\n7. If the passages answer only part of the question, answer that part with citations and say "
    "briefly which part the passages do not cover. Use the exact abstention sentence only when they "
    "answer none of it."
)


def variants(question: str, rename: str | None) -> dict[str, tuple[str, str]]:
    v = {
        "current": (P.ANSWER_SYSTEM, question),
        "identify": (P.ANSWER_SYSTEM + IDENTIFY_RULE, question),
        "identify+partial": (P.ANSWER_SYSTEM + IDENTIFY_RULE + PARTIAL_RULE, question),
    }
    if rename:
        v["current, paper named in question"] = (P.ANSWER_SYSTEM, rename)
    return v


async def retrieve_passages(notebook_id: str, question: str) -> list[dict]:
    cfg = preset("full")
    store = get_store()
    dq, sq = await asyncio.gather(dense_embedder().embed_query(question), sparse_embedder().embed_query(question))
    flt = store.scope_filter(notebook_id, None, cfg.include_references)
    cands = await store.hybrid_search(dq, sq, flt, mode="hybrid", limit=cfg.candidates, rrf_k=cfg.rrf_k)
    scores = await get_reranker(cfg.rerank_model).score(question, [c.text for c in cands])
    for c, s in zip(cands, scores, strict=True):
        c.rerank_score = s
    cands.sort(key=lambda c: c.rerank_score or 0.0, reverse=True)
    selected, used = [], 0
    for c in [c for c in cands if (c.rerank_score or 0) >= cfg.relevance_threshold][: cfg.top_k]:
        tokens = int(c.payload.get("token_count") or len(c.text) / 3.5)
        if selected and used + tokens > cfg.context_token_budget:
            continue
        used += tokens
        selected.append(c)
    return [
        {"label": f"S{i + 1}", "title": c.payload.get("title", ""), "headings": c.payload.get("headings", []),
         "page_start": c.payload.get("page_start"), "page_end": c.payload.get("page_end"), "text": c.text,
         "rerank_score": round(c.rerank_score or 0, 4)}
        for i, c in enumerate(selected)
    ]


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--notebook", required=True)
    ap.add_argument("--question", required=True)
    ap.add_argument("--rename", help="the same question with the source named explicitly")
    ap.add_argument("--expect", action="append", default=[], help="string a correct answer must contain")
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--out", default="")
    a = ap.parse_args()

    passages = await retrieve_passages(a.notebook, a.question)
    print("Evidence (identical for every variant):")
    for p in passages:
        print(f"  {p['label']} {p['rerank_score']:.3f}  {p['title'][:40]} > {' > '.join(p['headings'])[:50]}")
    sources = P.format_sources(passages)
    llm = chat_model(streaming=False)  # same model, temperature and token limit as production

    results = []
    for name, (system, q) in variants(a.question, a.rename).items():
        for run in range(a.runs):
            t0 = time.perf_counter()
            user = P.ANSWER_USER.format(sources=sources, question=q)
            msg = await llm.ainvoke([SystemMessage(system), HumanMessage(user)])
            text = str(msg.content).strip()
            abstained = P.ABSTAIN_TEXT.lower()[:40] in text.lower()
            correct = bool(a.expect) and all(e.lower() in text.lower() for e in a.expect)
            cited = sorted(set(re.findall(r"S\d+", text)))
            results.append({"variant": name, "run": run + 1, "abstained": abstained, "correct": correct,
                            "cited": cited, "seconds": round(time.perf_counter() - t0, 1), "answer": text})
            print(f"[{name} #{run + 1}] abstained={abstained} correct={correct} cited={cited} "
                  f"({results[-1]['seconds']}s)\n    {text[:220].replace(chr(10), ' ')}")

    print("\nSummary (correct / abstained, out of runs):")
    for name in dict.fromkeys(r["variant"] for r in results):
        rs = [r for r in results if r["variant"] == name]
        print(f"  {name:38s} correct {sum(r['correct'] for r in rs)}/{len(rs)}   "
              f"abstained {sum(r['abstained'] for r in rs)}/{len(rs)}")
    out = Path(a.out) if a.out else get_settings().data_dir / "experiments" / f"prompt_{int(time.time())}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"question": a.question, "passages": passages, "results": results}, indent=2),
                   encoding="utf-8")
    print(f"\nSaved {out}")


if __name__ == "__main__":
    asyncio.run(main())
