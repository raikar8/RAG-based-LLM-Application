import math

import numpy as np

LAB = "12_eval_stats"


def test_bootstrap_ci_brackets_the_mean(lab):
    scores = [1, 0, 1, 1, 0, 1, 1, 1, 0, 1] * 3
    mean, lo, hi = lab.bootstrap_ci(scores)
    assert math.isclose(mean, 0.7)
    assert lo < mean < hi and 0.5 < lo < 0.62 and 0.78 < hi < 0.9, f"got ({lo:.3f}, {hi:.3f})"


def test_bootstrap_ci_narrows_with_more_data(lab):
    _, lo1, hi1 = lab.bootstrap_ci([1, 0] * 10)
    _, lo2, hi2 = lab.bootstrap_ci([1, 0] * 250)
    assert (hi2 - lo2) < (hi1 - lo1) / 3, "25x the data should give a CI about 5x narrower"


def test_bootstrap_is_reproducible(lab):
    assert lab.bootstrap_ci([0.2, 0.9, 0.4, 0.7], seed=7) == lab.bootstrap_ci([0.2, 0.9, 0.4, 0.7], seed=7)


def test_paired_bootstrap_detects_consistent_gain(lab):
    rng = np.random.default_rng(0)
    a = rng.uniform(0.3, 0.7, size=40)
    assert lab.paired_bootstrap_p(a, a + 0.05) < 0.01, "B beats A on every question by 0.05"
    assert lab.paired_bootstrap_p(a, a - 0.05) > 0.99
    noise = rng.normal(0, 0.3, size=40)
    assert 0.05 < lab.paired_bootstrap_p(a, a + noise - noise.mean()) < 0.95, "zero mean difference: no evidence"


def test_mcnemar_counts_and_p(lab):
    a = [True] * 10 + [False] * 10
    b = [True] * 10 + [True] * 8 + [False] * 2
    n01, n10, p = lab.mcnemar_exact(a, b)
    assert (n01, n10) == (8, 0)
    assert math.isclose(p, 2 / 2**8), "8 wins vs 0 losses: two-sided p = 2 * 0.5^8"
    assert lab.mcnemar_exact([True, False], [True, False]) == (0, 0, 1.0)


def test_mcnemar_ignores_agreement(lab):
    # 1,000 questions both get right change nothing: only the discordant 3-vs-1 matters.
    a = [True] * 1000 + [False, False, False, True]
    b = [True] * 1000 + [True, True, True, False]
    _, _, p = lab.mcnemar_exact(a, b)
    assert math.isclose(p, 0.625), "3 wins vs 1 loss is weak evidence, however many ties there are"


def test_kappa(lab):
    assert lab.cohens_kappa(["y", "n", "y", "n"], ["y", "n", "y", "n"]) == 1.0
    k = lab.cohens_kappa(["y"] * 9 + ["n"], ["y"] * 10)
    assert math.isclose(k, 0.0), "90% raw agreement, but rater 2 always says yes: no agreement beyond chance"
    assert math.isclose(lab.cohens_kappa(list("yynn"), list("ynyn")), 0.0)
    assert lab.cohens_kappa(["y"] * 5, ["y"] * 5) == 1.0


def test_min_detectable_effect(lab):
    assert math.isclose(lab.min_detectable_effect(24), 1.96 * math.sqrt(0.25 / 24))
    assert lab.min_detectable_effect(24) > 0.19, "24 questions cannot resolve a 10-point difference"
