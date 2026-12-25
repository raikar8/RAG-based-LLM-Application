"""Lab 12: is config B really better than config A? Statistics for small eval sets.

You compare two RAG configurations on the SAME questions, so every test here is a paired test.
Pure Python + NumPy; seeded randomness so results are reproducible.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_12_eval_stats.py
"""

from __future__ import annotations

import math  # noqa: F401

import numpy as np  # noqa: F401


def bootstrap_ci(scores: list[float], n_boot: int = 10_000, alpha: float = 0.05,
                 seed: int = 0) -> tuple[float, float, float]:
    """Percentile bootstrap: resample the scores with replacement n_boot times, take each resample's mean.
    Return (mean, lower, upper) where lower/upper are the alpha/2 and 1 - alpha/2 quantiles of those means.
    Use rng = np.random.default_rng(seed) and rng.integers(0, n, size=(n_boot, n)) for the resample indices."""
    raise NotImplementedError("bootstrap_ci")  # TODO


def paired_bootstrap_p(a: list[float], b: list[float], n_boot: int = 10_000, seed: int = 0) -> float:
    """Paired bootstrap on per-question differences d = b - a. Resample the questions (the same index for both
    configs) and return the fraction of resampled mean differences that are <= 0: a one-sided p-value for
    'B is better than A'."""
    raise NotImplementedError("paired_bootstrap_p")  # TODO


def mcnemar_exact(a: list[bool], b: list[bool]) -> tuple[int, int, float]:
    """Exact McNemar test for paired pass/fail results. Only discordant questions matter:
    n01 = A failed and B passed, n10 = A passed and B failed. Under 'no difference' each discordant question is a
    fair coin flip, so the two-sided p-value = min(1, 2 * P(X <= min(n01, n10))) with X ~ Binomial(n01 + n10, 0.5).
    Return (n01, n10, p). With no discordant pairs, p = 1."""
    raise NotImplementedError("mcnemar_exact")  # TODO


def cohens_kappa(r1: list, r2: list) -> float:
    """Agreement between two raters (e.g. LLM judge vs human) beyond chance:
    kappa = (p_o - p_e) / (1 - p_e); p_o = observed agreement; p_e = sum over labels of p1(label) * p2(label).
    If p_e == 1 (both raters always give the same single label), return 1.0."""
    raise NotImplementedError("cohens_kappa")  # TODO


def min_detectable_effect(n: int, p: float = 0.5, z: float = 1.96) -> float:
    """Rough half-width of a 95% CI for a pass rate p on n questions: z * sqrt(p (1 - p) / n).
    A difference smaller than this is not something n questions can resolve."""
    raise NotImplementedError("min_detectable_effect")  # TODO