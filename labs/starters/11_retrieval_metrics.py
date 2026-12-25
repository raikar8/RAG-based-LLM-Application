"""Lab 11: retrieval metrics: Hit@k, MRR and nDCG@k, the judge-free core of RAG evaluation.

`ranked` is the list of retrieved ids, best first. `relevant` is the set of ids that answer the question.
For nDCG, `gains` maps id -> graded relevance (e.g. 2 = fully answers, 1 = partially, missing = 0).
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_11_retrieval_metrics.py
"""

from __future__ import annotations

import math  # noqa: F401


def hit_at_k(ranked: list[str], relevant: set[str], k: int) -> float:
    """1.0 if any relevant id is in the top k, else 0.0."""
    raise NotImplementedError("hit_at_k")


def reciprocal_rank(ranked: list[str], relevant: set[str]) -> float:
    """1 / (position of the first relevant id), positions starting at 1; 0.0 if none is retrieved."""
    raise NotImplementedError("reciprocal_rank")


def dcg_at_k(ranked: list[str], gains: dict[str, float], k: int) -> float:
    """Sum over the top k of gain / log2(position + 1), positions starting at 1."""
    raise NotImplementedError("dcg_at_k")


def ndcg_at_k(ranked: list[str], gains: dict[str, float], k: int) -> float:
    """DCG of this ranking divided by the DCG of the ideal ranking (all gains sorted descending). 0 if no gains."""
    raise NotImplementedError("ndcg_at_k")


def mean_metrics(runs: list[tuple[list[str], set[str]]], k: int) -> dict[str, float]:
    """Average Hit@k and MRR over (ranked, relevant) pairs, one per question.
    Return {"hit@<k>": ..., "mrr": ...}, e.g. {"hit@5": 0.8, "mrr": 0.61}."""
    raise NotImplementedError("mean_metrics")
