import numpy as np

LAB = "02_embeddings"
rng = np.random.default_rng(1)


def test_normalize_gives_unit_rows_and_handles_zeros(lab):
    x = np.vstack([rng.normal(size=(3, 6)), np.zeros(6)])
    n = lab.normalize(x)
    assert np.allclose(np.linalg.norm(n[:3], axis=1), 1.0)
    assert np.allclose(n[3], 0.0) and np.all(np.isfinite(n)), "a zero vector must stay zero, not become NaN"


def test_top_k_orders_by_cosine_not_dot_product(lab):
    docs = np.array([[10.0, 0.0], [0.6, 0.8], [0.0, 1.0]])
    q = np.array([0.0, 1.0])
    res = lab.top_k(q, docs, 2)
    assert [i for i, _ in res] == [2, 1], "doc 0 has a huge norm but points the wrong way: cosine ignores length"
    assert np.isclose(res[0][1], 1.0) and np.isclose(res[1][1], 0.8)


def test_top_k_breaks_ties_by_index(lab):
    docs = np.array([[1.0, 0.0], [2.0, 0.0], [0.0, 1.0]])
    assert [i for i, _ in lab.top_k(np.array([1.0, 0.0]), docs, 2)] == [0, 1]


def test_truncate_renormalises(lab):
    x = rng.normal(size=(4, 64))
    t = lab.truncate(x, 16)
    assert t.shape == (4, 16)
    assert np.allclose(np.linalg.norm(t, axis=1), 1.0), "re-normalise after dropping dimensions"
    assert np.allclose(t, x[:, :16] / np.linalg.norm(x[:, :16], axis=1, keepdims=True))


def test_int8_roundtrip_is_close_and_4x_smaller(lab):
    x = lab.normalize(rng.normal(size=(50, 256)))
    codes, scale = lab.quantize_int8(x)
    assert codes.dtype == np.int8 and codes.shape == x.shape and scale.shape == (50,)
    back = lab.dequantize_int8(codes, scale)
    assert np.max(np.abs(back - x)) <= scale.max() / 2 + 1e-9, "rounding error is at most half a step"
    assert codes.nbytes * 4 == x.astype(np.float32).nbytes


def test_int8_search_keeps_almost_all_neighbours(lab):
    docs = lab.normalize(rng.normal(size=(500, 128)))
    codes, scale = lab.quantize_int8(docs)
    approx_docs = lab.dequantize_int8(codes, scale)
    recalls = []
    for q in docs[:20] + 0.3 * rng.normal(size=(20, 128)):
        exact = [i for i, _ in lab.top_k(q, docs, 10)]
        approx = [i for i, _ in lab.top_k(q, approx_docs, 10)]
        recalls.append(lab.recall_at_k(exact, approx))
    assert np.mean(recalls) >= 0.95, f"int8 should keep >=95% of the top-10, got {np.mean(recalls):.2f}"


def test_recall_at_k(lab):
    assert lab.recall_at_k([1, 2, 3, 4], [4, 3, 9, 8]) == 0.5
