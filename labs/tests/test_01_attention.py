import numpy as np

LAB = "01_attention"
rng = np.random.default_rng(0)


def test_softmax_rows_sum_to_one(lab):
    p = lab.softmax(rng.normal(size=(4, 7)))
    assert np.allclose(p.sum(axis=-1), 1.0), "each row of a softmax must sum to 1"


def test_softmax_is_stable_for_huge_logits(lab):
    p = lab.softmax(np.array([[1000.0, 1001.0, 1002.0]]))
    assert np.all(np.isfinite(p)), "subtract the max before exp(): exp(1000) overflows to inf"
    assert np.allclose(p, lab.softmax(np.array([[0.0, 1.0, 2.0]]))), "softmax is shift-invariant"


def test_attention_matches_formula(lab):
    q, k, v = rng.normal(size=(5, 8)), rng.normal(size=(5, 8)), rng.normal(size=(5, 3))
    out, w = lab.attention(q, k, v)
    s = q @ k.T / np.sqrt(8)
    e = np.exp(s - s.max(axis=1, keepdims=True))
    ref_w = e / e.sum(axis=1, keepdims=True)
    assert w.shape == (5, 5) and out.shape == (5, 3)
    assert np.allclose(w, ref_w), "weights should be softmax(q kᵀ / sqrt(d)), scaled by sqrt(d)"
    assert np.allclose(out, ref_w @ v)


def test_causal_mask_blocks_the_future(lab):
    q, k, v = rng.normal(size=(6, 4)), rng.normal(size=(6, 4)), rng.normal(size=(6, 4))
    _, w = lab.attention(q, k, v, causal=True)
    assert np.allclose(np.triu(w, k=1), 0.0), "position i must give zero weight to positions > i"
    assert np.allclose(w.sum(axis=-1), 1.0)
    assert np.isclose(w[0, 0], 1.0), "the first token can only attend to itself"


def test_rope_preserves_length(lab):
    x = rng.normal(size=(10, 16))
    r = lab.rope(x, np.arange(10))
    assert np.allclose(np.linalg.norm(r, axis=1), np.linalg.norm(x, axis=1)), \
        "a rotation never changes a vector's length"


def test_rope_position_zero_is_identity(lab):
    x = rng.normal(size=(1, 8))
    assert np.allclose(lab.rope(x, np.array([0])), x), "at position 0 every angle is 0"


def test_rope_score_depends_only_on_relative_position(lab):
    q, k = rng.normal(size=(1, 32)), rng.normal(size=(1, 32))
    def score(m, n):
        return (lab.rope(q, np.array([m])) @ lab.rope(k, np.array([n])).T).item()
    assert np.isclose(score(7, 3), score(107, 103)), "shift both positions by 100: the score must not change"
    assert np.isclose(score(20, 0), score(45, 25))
    assert not np.isclose(score(7, 3), score(7, 4)), "a different distance should give a different score"
