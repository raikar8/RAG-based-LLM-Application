"""Follow-up condensing: the deterministic scorer and the history the condenser sees (no model needed)."""

from groundwork.evals.followups import check, dev_cases
from groundwork.harness.prompts import format_history


def test_check_requires_every_group_and_rejects_leaks():
    must = [["lora", "low-rank adaptation"], ["rank"], ["gpt-3", "gpt3"]]
    assert not check("What rank was used for GPT-3?", must)["ok"]
    assert check("What rank did LoRA use for GPT-3?", must)["ok"]
    res = check("How many heads do the Transformer and BERT base use?", [["bert"], ["head"]], ["the transformer"])
    assert not res["ok"] and res["leaked"] == ["the transformer"]


def test_history_keeps_user_turns_whole_and_trims_answers():
    history = [{"role": "user", "content": "What is LoRA? " + "x" * 400},
               {"role": "assistant", "content": "y" * 1000}]
    text = format_history(history)
    assert "x" * 400 in text
    assert "y" * 300 in text and "y" * 301 not in text


def test_dev_cases_build_history_from_previous_turns():
    spec = {"dev": [{"id": "c", "turns": [
        {"user": "q1", "assistant": "a1"},
        {"user": "q2", "must": [["x"]], "assistant": "a2"},
        {"user": "q3", "must": [["y"]]},
    ]}]}
    cases = dev_cases(spec)
    assert [c["id"] for c in cases] == ["c#2", "c#3"]
    assert [m["content"] for m in cases[1]["history"]] == ["q1", "a1", "q2", "a2"]
