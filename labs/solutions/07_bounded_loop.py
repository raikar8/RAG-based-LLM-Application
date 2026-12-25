r"""Lab 07: a bounded corrective-RAG loop in LangGraph (the same shape as this app's harness).

    START -> retrieve --(passages)--------------------------> generate -> END
                ^   \--(none, attempts < max)--> rewrite --+
                |                                          |
                +------------------------------------------+
                    \--(none, attempts == max)--> abstain -> END

The loop bound is enforced by the router, in code, not by asking the model to stop.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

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
        query = state.get("query") or state["question"]
        return {"query": query, "passages": retriever(query), "attempts": state.get("attempts", 0) + 1}

    def rewrite(state: State) -> State:
        return {"query": state["query"] + " rewritten"}

    def generate(state: State) -> State:
        return {"outcome": "answered", "answer": f"answer from {len(state['passages'])} passages"}

    def abstain(state: State) -> State:
        return {"outcome": "abstained", "answer": ABSTAIN}

    def after_retrieve(state: State) -> str:
        if state.get("passages"):
            return "generate"
        return "rewrite" if state["attempts"] < max_attempts else "abstain"

    g = StateGraph(State)
    g.add_node("retrieve", retrieve)
    g.add_node("rewrite", rewrite)
    g.add_node("generate", generate)
    g.add_node("abstain", abstain)
    g.add_edge(START, "retrieve")
    g.add_conditional_edges("retrieve", after_retrieve, ["generate", "rewrite", "abstain"])
    g.add_edge("rewrite", "retrieve")
    g.add_edge("generate", END)
    g.add_edge("abstain", END)
    return g.compile()
