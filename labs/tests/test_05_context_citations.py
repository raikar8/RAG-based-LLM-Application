LAB = "05_context_citations"


def P(lab, i, score, tokens):
    return lab.Passage(id=f"p{i}", text=f"passage {i}", score=score, tokens=tokens)


def test_threshold_and_sorting(lab):
    ps = [P(lab, 1, 0.2, 100), P(lab, 2, 0.9, 100), P(lab, 3, 0.01, 100)]
    sel, info = lab.pack_context(ps, threshold=0.05, top_k=5, budget=1000)
    assert [p.id for p in sel] == ["p2", "p1"], "sorted by score, and p3 is below the threshold"
    assert info["above_threshold"] == 2


def test_top_k_limit(lab):
    ps = [P(lab, i, 1 - i / 10, 10) for i in range(8)]
    sel, _ = lab.pack_context(ps, threshold=0.0, top_k=3, budget=1000)
    assert len(sel) == 3


def test_budget_skips_but_keeps_going(lab):
    ps = [P(lab, 1, 0.9, 600), P(lab, 2, 0.8, 600), P(lab, 3, 0.7, 300)]
    sel, info = lab.pack_context(ps, threshold=0.0, top_k=5, budget=1000)
    assert [p.id for p in sel] == ["p1", "p3"], "p2 doesn't fit, but the smaller p3 still does"
    assert info["trimmed"] == 1 and info["tokens"] == 900


def test_first_passage_always_kept(lab):
    sel, info = lab.pack_context([P(lab, 1, 0.9, 5000)], threshold=0.0, top_k=5, budget=1000)
    assert [p.id for p in sel] == ["p1"] and info["tokens"] == 5000


def test_nothing_relevant(lab):
    sel, info = lab.pack_context([P(lab, 1, 0.01, 10)], threshold=0.5, top_k=5, budget=100)
    assert sel == [] and info["above_threshold"] == 0, "an empty selection is what routes the graph to abstain"


def test_labels(lab):
    ps = [P(lab, 1, 0.9, 1), P(lab, 2, 0.8, 1)]
    assert {k: v.id for k, v in lab.label_passages(ps).items()} == {"S1": "p1", "S2": "p2"}


def test_citations_ok(lab):
    r = lab.check_citations("LoRA freezes the weights [S1]. It adds low-rank matrices [S1, S2].", {"S1", "S2"})
    assert r == {"ok": True, "uncited": [], "unknown": []}


def test_uncited_sentence_is_flagged(lab):
    r = lab.check_citations("LoRA freezes the weights [S1]. It is also magic.", {"S1"})
    assert not r["ok"] and r["uncited"] == ["It is also magic."]


def test_invented_source_is_flagged(lab):
    r = lab.check_citations("Rank 8 works well [S3].", {"S1", "S2"})
    assert not r["ok"] and r["unknown"] == ["S3"]


def test_abstention_is_valid(lab):
    assert lab.check_citations("I couldn't find this in the selected sources.", {"S1"})["ok"]
