"""Lab 11: retrieval metrics: Hit@k, MRR and nDCG@k, the judge-free core of RAG evaluation.

`ranked` is the list of retrieved ids, best first. `relevant` is the set of ids that answer the question.
For nDCG, `gains` maps id -> graded relevance (e.g. 2 = fully answers, 1 = partially, missing = 0).
"""

from __future__ import annotations

import math


def hit_at_k(ranked: list[str], relevant: set[str], k: int) -> float:
    """1.0 if any relevant id is in the top k, else 0.0."""
    return 1.0 if any(d in relevant for d in ranked[:k]) else 0.0


def reciprocal_rank(ranked: list[str], relevant: set[str]) -> float:
    """1 / (position of the first relevant id), positions starting at 1; 0.0 if none is retrieved."""
    for i, d in enumerate(ranked, start=1):
        if d in relevant:
            return 1.0 / i
    return 0.0


def dcg_at_k(ranked: list[str], gains: dict[str, float], k: int) -> float:
    """Sum over the top k of gain / log2(position + 1), positions starting at 1."""
    return sum(gains.get(d, 0.0) / math.log2(i + 1) for i, d in enumerate(ranked[:k], start=1))


def ndcg_at_k(ranked: list[str], gains: dict[str, float], k: int) -> float:
    """DCG of this ranking divided by the DCG of the ideal ranking (all gains sorted descending). 0 if no gains."""
    ideal = sorted(gains.values(), reverse=True)[:k]
    idcg = sum(g / math.log2(i + 1) for i, g in enumerate(ideal, start=1))
    return dcg_at_k(ranked, gains, k) / idcg if idcg > 0 else 0.0


def mean_metrics(runs: list[tuple[list[str], set[str]]], k: int) -> dict[str, float]:
    """Average Hit@k and MRR over (ranked, relevant) pairs, one per question."""
    n = len(runs)
    return {
        f"hit@{k}": sum(hit_at_k(r, rel, k) for r, rel in runs) / n,
        "mrr": sum(reciprocal_rank(r, rel) for r, rel in runs) / n,
    }
