import math

LAB = "03_bm25"

DOCS = [
    ["the", "transformer", "uses", "attention"],
    ["lora", "adds", "low", "rank", "adapters", "to", "frozen", "weights"],
    ["attention", "attention", "attention", "is", "all", "you", "need"],
    ["retrieval", "augmented", "generation", "grounds", "answers", "in", "documents"],
    ["the", "cat", "sat", "on", "the", "mat"],
]


def test_idf_rare_terms_weigh_more(lab):
    assert lab.idf("lora", DOCS) > lab.idf("attention", DOCS), "a term in 1 of 5 docs must outweigh one in 2 of 5"
    assert math.isclose(lab.idf("lora", DOCS), math.log(1 + (5 - 1 + 0.5) / 1.5))
    assert lab.idf("the", DOCS) > 0, "the Lucene idf variant is never negative"


def test_scores_known_value(lab):
    s = lab.bm25_scores(["attention"], DOCS)
    avgdl = sum(map(len, DOCS)) / 5
    idf = math.log(1 + (5 - 2 + 0.5) / 2.5)
    expected0 = idf * 1 * 2.5 / (1 + 1.5 * (1 - 0.75 + 0.75 * 4 / avgdl))
    assert math.isclose(s[0], expected0, rel_tol=1e-9), "check tf, document-length normalisation and idf"
    assert s[1] == 0 and s[3] == 0 and s[4] == 0, "documents without the term score 0"


def test_term_frequency_saturates(lab):
    s = lab.bm25_scores(["attention"], DOCS)
    assert s[2] > s[0], "more occurrences score higher..."
    assert s[2] < 3 * s[0], "...but with diminishing returns (k1 saturation), not linearly"


def test_b_zero_disables_length_normalisation(lab):
    docs = [["x", "pad"], ["x"] + ["pad"] * 20]
    s = lab.bm25_scores(["x"], docs, b=0.0)
    assert math.isclose(s[0], s[1]), "with b = 0 document length is ignored"
    s = lab.bm25_scores(["x"], docs, b=0.75)
    assert s[0] > s[1], "with b > 0 the long document is penalised"


def test_rank_returns_only_matches(lab):
    assert lab.rank(["attention", "transformer"], DOCS, k=5) == [0, 2]
    assert lab.rank(["nothing"], DOCS, k=3) == []
