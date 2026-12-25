"""Lab 12: is config B really better than config A? Statistics for small eval sets.

You compare two RAG configurations on the SAME questions, so every test here is a paired test.
Pure Python + NumPy; seeded randomness so results are reproducible.
"""

from __future__ import annotations

import math

import numpy as np


def bootstrap_ci(scores: list[float], n_boot: int = 10_000, alpha: float = 0.05,
                 seed: int = 0) -> tuple[float, float, float]:
    """Percentile bootstrap: resample the scores with replacement n_boot times, take each resample's mean.
    Return (mean, lower, upper) where lower/upper are the alpha/2 and 1 - alpha/2 quantiles of those means.
    Use rng = np.random.default_rng(seed) and rng.integers(0, n, size=(n_boot, n)) for the resample indices."""
    x = np.asarray(scores, dtype=float)
    rng = np.random.default_rng(seed)
    means = x[rng.integers(0, len(x), size=(n_boot, len(x)))].mean(axis=1)
    return float(x.mean()), float(np.quantile(means, alpha / 2)), float(np.quantile(means, 1 - alpha / 2))


def paired_bootstrap_p(a: list[float], b: list[float], n_boot: int = 10_000, seed: int = 0) -> float:
    """Paired bootstrap on per-question differences d = b - a. Resample the questions (the same index for both
    configs) and return the fraction of resampled mean differences that are <= 0: a one-sided p-value for
    'B is better than A'."""
    d = np.asarray(b, dtype=float) - np.asarray(a, dtype=float)
    rng = np.random.default_rng(seed)
    means = d[rng.integers(0, len(d), size=(n_boot, len(d)))].mean(axis=1)
    return float(np.mean(means <= 0))


def mcnemar_exact(a: list[bool], b: list[bool]) -> tuple[int, int, float]:
    """Exact McNemar test for paired pass/fail results. Only discordant questions matter:
    n01 = A failed and B passed, n10 = A passed and B failed. Under 'no difference' each discordant question is a
    fair coin flip, so the two-sided p-value = min(1, 2 * P(X <= min(n01, n10))) with X ~ Binomial(n01 + n10, 0.5).
    Return (n01, n10, p). With no discordant pairs, p = 1."""
    n01 = sum(1 for x, y in zip(a, b, strict=True) if not x and y)
    n10 = sum(1 for x, y in zip(a, b, strict=True) if x and not y)
    n = n01 + n10
    if n == 0:
        return 0, 0, 1.0
    k = min(n01, n10)
    tail = sum(math.comb(n, i) for i in range(k + 1)) / 2 ** n
    return n01, n10, min(1.0, 2 * tail)


def cohens_kappa(r1: list, r2: list) -> float:
    """Agreement between two raters (e.g. LLM judge vs human) beyond chance:
    kappa = (p_o - p_e) / (1 - p_e); p_o = observed agreement; p_e = sum over labels of p1(label) * p2(label).
    If p_e == 1 (both raters always give the same single label), return 1.0."""
    n = len(r1)
    labels = set(r1) | set(r2)
    po = sum(x == y for x, y in zip(r1, r2, strict=True)) / n
    pe = sum((r1.count(lab) / n) * (r2.count(lab) / n) for lab in labels)
    return 1.0 if pe == 1 else (po - pe) / (1 - pe)


def min_detectable_effect(n: int, p: float = 0.5, z: float = 1.96) -> float:
    """Rough half-width of a 95% CI for a pass rate p on n questions: z * sqrt(p (1 - p) / n).
    A difference smaller than this is not something n questions can resolve."""
    return z * math.sqrt(p * (1 - p) / n)
