import math

LAB = "04_rrf"


def test_single_list_keeps_order(lab):
    out = lab.rrf([["a", "b", "c"]])
    assert [d for d, _ in out] == ["a", "b", "c"]
    assert math.isclose(out[0][1], 1 / 61), "rank starts at 1, so the top item scores 1/(60+1)"


def test_agreement_beats_a_single_first_place(lab):
    dense = ["x", "shared", "y"]
    sparse = ["z", "shared", "w"]
    top = lab.rrf([dense, sparse])[0][0]
    assert top == "shared", "an item ranked 2nd by both lists beats items ranked 1st by only one"


def test_scores_add_across_lists(lab):
    out = dict(lab.rrf([["a", "b"], ["b", "a"]], k=10))
    assert math.isclose(out["a"], 1 / 11 + 1 / 12) and math.isclose(out["b"], 1 / 12 + 1 / 11)


def test_ties_break_alphabetically_and_duplicates_count_once(lab):
    out = lab.rrf([["b", "a"], ["a", "b"]])
    assert [d for d, _ in out] == ["a", "b"]
    dup = dict(lab.rrf([["a", "a", "b"]]))
    assert math.isclose(dup["a"], 1 / 61), "a repeat keeps only its best rank"
    assert math.isclose(dup["b"], 1 / 63), "b is still at position 3"


def test_k_controls_how_much_the_top_dominates(lab):
    lists = [["a", "b", "c", "d"], ["d", "c", "b", "a"]]
    low = dict(lab.rrf(lists, k=1))
    assert low["a"] > low["b"], "small k: first places dominate"
    high = dict(lab.rrf(lists, k=1000))
    assert math.isclose(high["a"], high["b"], rel_tol=1e-3), "large k: positions barely matter"


def test_weighted_rrf_trusts_the_stronger_list(lab):
    dense, sparse = ["d1", "s1"], ["s1", "d1"]
    assert lab.weighted_rrf([dense, sparse], [1.0, 1.0])[0][0] == "d1"  # tie broken alphabetically
    assert lab.weighted_rrf([dense, sparse], [1.0, 2.0])[0][0] == "s1"
