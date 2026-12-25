import pytest
from langgraph.errors import GraphRecursionError

LAB = "07_bounded_loop"


class Retriever:
    """Fake retriever: succeeds once the query has been rewritten `needs` times. Counts its calls."""
    def __init__(self, needs: int):
        self.needs, self.calls = needs, []
    def __call__(self, query: str) -> list[str]:
        self.calls.append(query)
        return ["p1", "p2"] if query.count("rewritten") >= self.needs else []


def test_answers_on_first_try(lab):
    r = Retriever(needs=0)
    out = lab.build_graph(r, max_attempts=2).invoke({"question": "what is lora"})
    assert out["outcome"] == "answered" and out["attempts"] == 1
    assert out["answer"] == "answer from 2 passages" and r.calls == ["what is lora"]


def test_rewrites_once_then_answers(lab):
    r = Retriever(needs=1)
    out = lab.build_graph(r, max_attempts=2).invoke({"question": "q"})
    assert out["outcome"] == "answered" and out["attempts"] == 2
    assert r.calls == ["q", "q rewritten"], "the second retrieval must use the rewritten query"


def test_abstains_when_attempts_run_out(lab):
    r = Retriever(needs=99)
    out = lab.build_graph(r, max_attempts=3).invoke({"question": "q"})
    assert out["outcome"] == "abstained" and out["answer"] == lab.ABSTAIN
    assert out["attempts"] == 3 and len(r.calls) == 3, "exactly max_attempts retrievals, then stop"


def test_max_attempts_one_never_rewrites(lab):
    r = Retriever(needs=1)
    out = lab.build_graph(r, max_attempts=1).invoke({"question": "q"})
    assert out["outcome"] == "abstained" and r.calls == ["q"]


def test_recursion_limit_is_the_backstop(lab):
    # A misconfigured loop bound (here 1,000 attempts) is still stopped by LangGraph's recursion_limit.
    graph = lab.build_graph(Retriever(needs=10_000), max_attempts=1_000)
    with pytest.raises(GraphRecursionError):
        graph.invoke({"question": "q"}, config={"recursion_limit": 10})
