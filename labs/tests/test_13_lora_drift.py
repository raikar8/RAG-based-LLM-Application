import numpy as np

LAB = "13_lora_drift"
rng = np.random.default_rng(5)


def test_lora_starts_as_a_no_op(lab):
    W = rng.normal(size=(6, 10))
    B, A = lab.lora_init(6, 10, r=2)
    assert B.shape == (6, 2) and A.shape == (2, 10) and np.all(B == 0), "B starts at zero"
    x = rng.normal(size=(3, 10))
    assert np.allclose(lab.lora_forward(x, W, B, A, alpha=16), x @ W.T), "an untrained adapter changes nothing"


def test_forward_equals_merged_weight(lab):
    W, B, A = rng.normal(size=(6, 10)), rng.normal(size=(6, 4)), rng.normal(size=(4, 10))
    x = rng.normal(size=(5, 10))
    merged = lab.lora_merge(W, B, A, alpha=8)
    assert np.allclose(lab.lora_forward(x, W, B, A, alpha=8), x @ merged.T), "merging must not change outputs"
    assert np.allclose(merged - W, 2 * B @ A), "the update is scaled by alpha / r = 8 / 4"
    assert np.linalg.matrix_rank(merged - W) <= 4, "the update has rank at most r"


def test_lora_param_count(lab):
    # one 4096 x 4096 attention projection at r = 16
    assert lab.lora_params(4096, 4096, 16) == 131_072
    assert lab.lora_params(4096, 4096, 16) / (4096 * 4096) < 0.01, "under 1% of the full matrix"


def test_psi_stable_vs_shifted(lab):
    ref = rng.normal(0, 1, 5000)
    assert lab.psi(ref, rng.normal(0, 1, 5000)) < 0.1, "same distribution: stable"
    assert lab.psi(ref, rng.normal(1.0, 1, 5000)) > 0.25, "mean shifted by 1 SD: major drift"
    assert np.isfinite(lab.psi(ref, np.full(100, 50.0))), "values far outside the reference must still land in a bin"


def test_ks(lab):
    assert lab.ks_statistic(np.array([1.0, 2, 3]), np.array([1.0, 2, 3])) == 0.0
    assert lab.ks_statistic(np.array([0.0, 1]), np.array([5.0, 6])) == 1.0, "no overlap: the CDFs differ by 1"
    a, b = rng.normal(0, 1, 2000), rng.normal(0.5, 1, 2000)
    assert 0.15 < lab.ks_statistic(a, b) < 0.25, "a 0.5 SD shift gives KS of about 0.2"


def test_drift_alert(lab):
    ref = rng.normal(0.6, 0.1, 3000)  # e.g. top reranker score last week
    ok = lab.drift_alert(ref, rng.normal(0.6, 0.1, 500))
    bad = lab.drift_alert(ref, rng.normal(0.4, 0.1, 500))  # retrieval got worse
    assert ok["drift"] is False and bad["drift"] is True and bad["psi"] > ok["psi"] and bad["ks"] > ok["ks"]
