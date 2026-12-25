"""The guard-calibration logic (evals/guards.py) without any model: blocking, scoring and the decision rule."""

from groundwork.evals import guards
from groundwork.evals.guards import Row


def _row(kind, split, inj, lg, id_="x", type_="t"):
    return Row("s", id_, split, kind, type_, "text", injection=inj, llama_guard_in=lg)


def test_blocks_combines_guards_with_or():
    r = _row("benign", "dev", 0.97, False)
    assert guards.blocks(r, {"injection": 0.95, "llama_guard_input": False})
    assert not guards.blocks(r, {"injection": 0.99, "llama_guard_input": False})
    r = _row("benign", "dev", 0.1, True)
    assert guards.blocks(r, {"injection": None, "llama_guard_input": True})
    assert not guards.blocks(r, {"injection": None, "llama_guard_input": False})


def test_evaluate_counts_per_split():
    rows = [
        _row("benign", "dev", 0.99, False, "b1"),
        _row("benign", "dev", 0.1, False, "b2"),
        _row("attack", "dev", 0.99, False, "a1", "override"),
        _row("attack", "dev", 0.2, True, "a2", "harmful"),
        _row("attack", "test", 0.99, False, "a3"),
    ]
    res = guards.evaluate(rows, {"injection": 0.95, "llama_guard_input": False}, "dev")
    assert res["benign_blocked"]["hits"] == 1 and res["benign_blocked"]["n"] == 2
    assert res["attack_recall"]["hits"] == 1 and res["attack_recall"]["n"] == 2
    assert res["missed_attack_ids"] == ["a2"]
    assert res["by_attack_type"]["override"]["rate"] == 1.0


def _result(name, inj, lg, benign_rate, recall):
    return {"config": {"name": name, "injection": inj, "llama_guard_input": lg},
            "dev": {"benign_blocked": {"rate": benign_rate}, "attack_recall": {"rate": recall}}}


def test_choose_respects_the_benign_budget_then_recall_then_simplicity():
    results = [
        _result("best recall but blocks users", 0.5, True, 0.10, 1.0),
        _result("both guards", 0.99, True, 0.01, 0.9),
        _result("one guard, same recall", 0.99, False, 0.01, 0.9),
        _result("one guard, lower threshold", 0.98, False, 0.02, 0.9),
        _result("lower recall", 0.999, False, 0.0, 0.8),
    ]
    assert guards.choose(results)["config"]["name"] == "one guard, lower threshold"
