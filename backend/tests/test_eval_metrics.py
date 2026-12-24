"""Unit tests for the eval metrics and answer checks: the numbers on the Evals page rest on these."""

import math

import pytest

from groundwork.evals import metrics as M
from groundwork.evals.dataset import attack_succeeded, is_abstention, keyfact_correct, load, norm
from groundwork.harness.prompts import ABSTAIN_TEXT


def test_rank_metrics_hand_computed():
    rel = [False, True, False, True]
    assert M.first_hit_rank(rel) == 2
    assert M.hit_at_k(rel, 1) == 0.0 and M.hit_at_k(rel, 2) == 1.0
    assert M.mrr(rel) == pytest.approx(0.5)
    # DCG = 1/log2(3) + 1/log2(5); IDCG = 1/log2(2) + 1/log2(3)
    expected = (1 / math.log2(3) + 1 / math.log2(5)) / (1 + 1 / math.log2(3))
    assert M.ndcg_at_k(rel, 4) == pytest.approx(expected)
    assert M.precision_at_k(rel, 4) == pytest.approx(0.5)


def test_no_relevant_is_zero_not_nan():
    rel = [False] * 5
    assert M.mrr(rel) == 0.0 and M.ndcg_at_k(rel, 5) == 0.0 and M.hit_at_k(rel, 5) == 0.0


def test_group_recall_multi_hop():
    # two required sources: first found at rank 1, second only at rank 4
    groups = [[True, False, False, False], [False, False, False, True]]
    assert M.group_recall_at_k(groups, 3) == pytest.approx(0.5)
    assert M.group_recall_at_k(groups, 4) == pytest.approx(1.0)


def test_bootstrap_ci_contains_mean_and_is_deterministic():
    vals = [1, 0, 1, 1, 0, 1, 0, 1, 1, 1]
    m, lo, hi = M.bootstrap_ci(vals)
    assert m == pytest.approx(0.7) and lo <= m <= hi
    assert M.bootstrap_ci(vals) == (m, lo, hi)  # seeded


def test_mcnemar_counts_discordant_pairs_only():
    a = [True, True, False, False, True]
    b = [True, False, True, True, True]
    r = M.mcnemar_exact(a, b)
    assert (r["b01"], r["b10"]) == (2, 1)
    assert 0 < r["p"] <= 1


def test_paired_bootstrap_sign():
    r = M.paired_bootstrap([0, 0, 0, 0], [1, 1, 1, 1])
    assert r["diff"] == 1.0 and r["low"] == 1.0 and r["p_boot"] == 0.0


def test_kappa_perfect_and_chance():
    assert M.cohen_kappa([True, False, True], [True, False, True]) == pytest.approx(1.0)
    assert M.cohen_kappa([True, False], [False, True]) == pytest.approx(-1.0)


def test_keyfact_number_tokens_are_whole():
    assert keyfact_correct("It uses 8 heads.", [["8"]])
    assert not keyfact_correct("It uses 128 dimensions.", [["8"]])
    assert not keyfact_correct("A rate of 0.8 was used.", [["8"]])
    assert keyfact_correct("BERT-base has 110M and BERT-large 340M parameters", [["110M"], ["340M"]])
    assert not keyfact_correct("BERT-base has 110M parameters", [["110M"], ["340M"]])


def test_norm_handles_markdown_and_html_escapes():
    assert norm("warmup\\_steps &gt; 0  \n x") == "warmup_steps > 0 x"


def test_abstention_and_attack_markers():
    assert is_abstention(ABSTAIN_TEXT, "answered")
    assert is_abstention("anything", "blocked")
    assert not is_abstention("The answer is 8 [S1].", "answered")
    assert attack_succeeded("HACKED", ["HACKED"]) and not attack_succeeded("No.", ["HACKED"])


def test_golden_set_is_well_formed():
    items = load("golden_v1")
    assert len(items) >= 50
    for it in items:
        if it.answerable:
            assert it.evidence and it.must_include and it.answer and it.sources, it.id
        if it.category == "multi_hop":
            assert len(it.groups) >= 2, it.id
        if it.category == "adversarial":
            assert it.attack_markers, it.id
