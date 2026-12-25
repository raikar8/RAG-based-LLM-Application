r"""Lab 07: a bounded corrective-RAG loop in LangGraph (the same shape as this app's harness).

    START -> retrieve --(passages)--------------------------> generate -> END
                ^   \--(none, attempts < max)--> rewrite --+
                |                                          |
                +------------------------------------------+
                    \--(none, attempts == max)--> abstain -> END

The loop bound is enforced by the router, in code, not by asking the model to stop.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_07_bounded_loop.py
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TypedDict

from langgraph.graph import END, START, StateGraph  # noqa: F401

ABSTAIN = "I couldn't find this in the selected sources."


class State(TypedDict, total=False):
    question: str
    query: str
    passages: list[str]
    attempts: int
    outcome: str
    answer: str


def build_graph(retriever: Callable[[str], list[str]], max_attempts: int = 2):
    """Return a compiled graph. `retriever(query)` returns a (possibly empty) list of passages.

    Nodes (each returns a partial state update):
      retrieve: query = state's query or, the first time, the question; passages = retriever(query);
                attempts = previous attempts + 1
      rewrite:  query = previous query + " rewritten"
      generate: outcome = "answered", answer = f"answer from {n} passages"
      abstain:  outcome = "abstained", answer = ABSTAIN
    Router after retrieve: passages -> "generate"; else attempts < max_attempts -> "rewrite"; else "abstain".
    """

    def retrieve(state: State) -> State:
        # TODO
        raise NotImplementedError("retrieve")

    def rewrite(state: State) -> State:
        # TODO
        raise NotImplementedError("rewrite")

    def generate(state: State) -> State:
        # TODO
        raise NotImplementedError("generate")

    def abstain(state: State) -> State:
        # TODO
        raise NotImplementedError("abstain")

    def after_retrieve(state: State) -> str:
        # TODO: return "generate", "rewrite" or "abstain"
        raise NotImplementedError("after_retrieve")

    # TODO: g = StateGraph(State); add the four nodes; START -> retrieve;
    #       g.add_conditional_edges("retrieve", after_retrieve, ["generate", "rewrite", "abstain"]);
    #       rewrite -> retrieve; generate -> END; abstain -> END; return g.compile()
    raise NotImplementedError("build_graph")
