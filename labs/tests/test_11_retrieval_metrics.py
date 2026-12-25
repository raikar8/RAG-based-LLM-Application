import math

LAB = "11_retrieval_metrics"


def test_hit_at_k(lab):
    assert lab.hit_at_k(["a", "b", "c"], {"c"}, 3) == 1.0
    assert lab.hit_at_k(["a", "b", "c"], {"c"}, 2) == 0.0, "c is at position 3, outside the top 2"
    assert lab.hit_at_k([], {"a"}, 5) == 0.0


def test_reciprocal_rank_uses_first_relevant(lab):
    assert lab.reciprocal_rank(["x", "a", "b"], {"a", "b"}) == 0.5
    assert lab.reciprocal_rank(["a"], {"a"}) == 1.0
    assert lab.reciprocal_rank(["x", "y"], {"a"}) == 0.0


def test_dcg_discounts_by_position(lab):
    g = {"a": 2.0, "b": 1.0}
    assert math.isclose(lab.dcg_at_k(["a", "b"], g, 2), 2 / math.log2(2) + 1 / math.log2(3))
    assert lab.dcg_at_k(["b", "a"], g, 2) < lab.dcg_at_k(["a", "b"], g, 2), "the better doc first scores higher"


def test_ndcg_is_one_for_ideal_order(lab):
    g = {"a": 2.0, "b": 1.0, "c": 1.0}
    assert math.isclose(lab.ndcg_at_k(["a", "b", "c", "x"], g, 3), 1.0)
    assert math.isclose(lab.ndcg_at_k(["a", "c", "b"], g, 3), 1.0), "equal gains in either order are both ideal"
    v = lab.ndcg_at_k(["x", "b", "a"], g, 3)
    assert 0 < v < 1
    assert lab.ndcg_at_k(["a"], {}, 3) == 0.0, "no relevant documents: define nDCG as 0, don't divide by zero"


def test_ndcg_ideal_uses_all_known_gains(lab):
    # The ideal ranking is built from the labels, not from what was retrieved.
    g = {"a": 1.0, "b": 1.0}
    assert lab.ndcg_at_k(["a", "x"], g, 2) < 1.0, "b was relevant but missed, so this ranking is not ideal"


def test_mean_metrics(lab):
    runs = [(["a", "b"], {"a"}), (["x", "b"], {"b"}), (["x", "y"], {"z"})]
    m = lab.mean_metrics(runs, k=1)
    assert math.isclose(m["hit@1"], 1 / 3) and math.isclose(m["mrr"], (1 + 0.5 + 0) / 3)
