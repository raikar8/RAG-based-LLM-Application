"""Metrics and statistics for the offline evals. Pure numpy/scipy, no models.

Retrieval metrics use *span-based relevance*: a retrieved chunk is relevant iff it contains one of the
question's gold evidence spans. That makes the labels independent of chunk ids, so they survive
re-chunking (which a chunk-size sweep needs).

Uncertainty: every rate is reported with a 95% percentile-bootstrap CI over questions. Comparisons
between two configurations on the same questions use a paired bootstrap on the difference, plus an
exact McNemar test for binary outcomes (correct / not correct).
"""

from __future__ import annotations

import math
from collections.abc import Sequence

import numpy as np
from scipy.stats import binomtest

RNG_SEED = 20261224
N_BOOT = 2000


# ------------------------------------------------------------------ retrieval
def first_hit_rank(rel: Sequence[bool]) -> int | None:
    for i, r in enumerate(rel):
        if r:
            return i + 1
    return None


def hit_at_k(rel: Sequence[bool], k: int) -> float:
    return float(any(rel[:k]))


def mrr(rel: Sequence[bool], k: int | None = None) -> float:
    r = first_hit_rank(rel[:k] if k else rel)
    return 1.0 / r if r else 0.0


def ndcg_at_k(rel: Sequence[bool], k: int) -> float:
    """Binary-relevance nDCG; the ideal ranking puts every relevant retrieved chunk first."""
    gains = [1.0 / math.log2(i + 2) for i, r in enumerate(rel[:k]) if r]
    n_rel = min(sum(bool(r) for r in rel), k)
    ideal = sum(1.0 / math.log2(i + 2) for i in range(n_rel))
    return sum(gains) / ideal if ideal else 0.0


def group_recall_at_k(group_hits: Sequence[Sequence[bool]], k: int) -> float:
    """Fraction of required evidence groups (one per source for multi-hop) found in the top k."""
    if not group_hits:
        return 0.0
    return sum(any(g[:k]) for g in group_hits) / len(group_hits)


def precision_at_k(rel: Sequence[bool], k: int) -> float:
    top = rel[:k]
    return sum(top) / len(top) if top else 0.0


# ------------------------------------------------------------------ statistics
def bootstrap_ci(values: Sequence[float], n_boot: int = N_BOOT, alpha: float = 0.05) -> tuple[float, float, float]:
    """Mean with a percentile-bootstrap (1-alpha) CI. Returns (mean, low, high)."""
    x = np.asarray([v for v in values if v is not None], dtype=float)
    if x.size == 0:
        return (float("nan"),) * 3
    rng = np.random.default_rng(RNG_SEED)
    idx = rng.integers(0, x.size, size=(n_boot, x.size))
    means = x[idx].mean(axis=1)
    return float(x.mean()), float(np.quantile(means, alpha / 2)), float(np.quantile(means, 1 - alpha / 2))


def paired_bootstrap(a: Sequence[float], b: Sequence[float], n_boot: int = N_BOOT) -> dict:
    """Difference b - a on the same questions: mean, 95% CI, and a two-sided bootstrap p-value."""
    x, y = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    d = y - x
    rng = np.random.default_rng(RNG_SEED)
    idx = rng.integers(0, d.size, size=(n_boot, d.size))
    boots = d[idx].mean(axis=1)
    p = 2 * min((boots <= 0).mean(), (boots >= 0).mean())
    return {"diff": float(d.mean()), "low": float(np.quantile(boots, 0.025)),
            "high": float(np.quantile(boots, 0.975)), "p_boot": float(min(1.0, p)), "n": int(d.size)}


def mcnemar_exact(a: Sequence[bool], b: Sequence[bool]) -> dict:
    """Exact McNemar test on paired binary outcomes (b01 = a wrong & b right, b10 = a right & b wrong)."""
    b01 = sum((not x) and y for x, y in zip(a, b, strict=True))
    b10 = sum(x and (not y) for x, y in zip(a, b, strict=True))
    n = b01 + b10
    p = binomtest(b01, n, 0.5).pvalue if n else 1.0
    return {"b01": b01, "b10": b10, "p": float(p)}


def wilson_ci(hits: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """95% Wilson score interval for a proportion. Unlike the bootstrap, it stays sensible at 0/n and n/n:
    0 benign blocks out of 52 is not "a 0% rate", it is "somewhere between 0% and about 7%"."""
    if n == 0:
        return (0.0, 0.0)
    p = hits / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return (max(0.0, centre - half), min(1.0, centre + half))


def percentile(values: Sequence[float], q: float) -> float | None:
    x = [v for v in values if v is not None]
    return float(np.percentile(x, q)) if x else None


def summarize_rate(values: Sequence[float]) -> dict:
    m, lo, hi = bootstrap_ci(values)
    return {"mean": m, "low": lo, "high": hi, "n": len([v for v in values if v is not None])}


def cohen_kappa(a: Sequence[bool], b: Sequence[bool]) -> float | None:
    """Agreement between two binary raters beyond chance (here: key-fact check vs LLM judge)."""
    n = len(a)
    if n == 0:
        return None
    po = sum(x == y for x, y in zip(a, b, strict=True)) / n
    pa, pb = sum(a) / n, sum(b) / n
    pe = pa * pb + (1 - pa) * (1 - pb)
    return float((po - pe) / (1 - pe)) if pe < 1 else None
