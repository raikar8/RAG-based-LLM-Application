"""The harness as a LangGraph state machine.

    START -> guard_input --blocked--------------------------------------------------------+
                 |                                                                         |
               route -+-> chitchat ------------------------------------------------------+ |
                      +-> overview_context ----------------------+                       | |
                      +-> condense -> [rewrite] -> retrieve -> rerank -> grade           | |
                                          ^                               | hits         | |
                                          +--------- no hits (bounded) ---+              | |
                                                                          v              | |
                                                   generate <---- regenerate ----+       | |
                                                      |                          |       | |
                                                   verify --supported---> guard_output --+-+-> finalize -> END
                                                      +--unsupported--> abstain ----------+

Loops are bounded (max retrieval / generation attempts) so a request can never spin forever: an
explicit harness rule, not something the model is trusted to respect.
"""

from __future__ import annotations

from functools import lru_cache

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.runtime import Runtime

from groundwork.harness import nodes as N
from groundwork.harness.config import HarnessContext

NODE_ORDER = [
    "guard_input", "route", "condense", "rewrite", "retrieve", "rerank", "grade",
    "overview_context", "generate", "verify", "guard_output", "abstain", "chitchat", "finalize",
]


def after_guard(state: N.RagState) -> str:
    return "finalize" if state.get("outcome") == "blocked" else "route"


def after_route(state: N.RagState, runtime: Runtime[HarnessContext]) -> str:
    if runtime.context.config.closed_book and state.get("route") != "chitchat":
        return "generate"
    return {"chitchat": "chitchat", "overview": "overview_context"}.get(state.get("route", ""), "condense")


def after_condense(state: N.RagState, runtime: Runtime[HarnessContext]) -> str:
    return "rewrite" if runtime.context.config.query_rewrite == "always" else "retrieve"


def after_grade(state: N.RagState, runtime: Runtime[HarnessContext]) -> str:
    cfg = runtime.context.config
    if state.get("passages"):
        return "generate"
    if cfg.query_rewrite != "off" and state.get("retrieval_attempts", 0) < cfg.max_retrieval_attempts:
        return "rewrite"
    return "abstain"


def after_verify(state: N.RagState) -> str:
    outcome = state.get("outcome")
    if outcome == "regenerate":
        return "generate"
    if outcome == "unsupported":
        return "abstain"
    return "guard_output"


def build_graph() -> CompiledStateGraph:
    g = StateGraph(N.RagState, context_schema=HarnessContext)
    for name in NODE_ORDER:
        g.add_node(name, getattr(N, name))
    g.add_edge(START, "guard_input")
    g.add_conditional_edges("guard_input", after_guard, ["route", "finalize"])
    g.add_conditional_edges("route", after_route, ["chitchat", "overview_context", "condense", "generate"])
    g.add_conditional_edges("condense", after_condense, ["rewrite", "retrieve"])
    g.add_edge("rewrite", "retrieve")
    g.add_edge("retrieve", "rerank")
    g.add_edge("rerank", "grade")
    g.add_conditional_edges("grade", after_grade, ["generate", "rewrite", "abstain"])
    g.add_edge("overview_context", "generate")
    g.add_edge("generate", "verify")
    g.add_conditional_edges("verify", after_verify, ["generate", "abstain", "guard_output"])
    g.add_edge("guard_output", "finalize")
    g.add_edge("chitchat", "finalize")
    g.add_edge("abstain", "finalize")
    g.add_edge("finalize", END)
    return g.compile(name="groundwork-harness")


@lru_cache
def get_graph() -> CompiledStateGraph:
    return build_graph()


def mermaid() -> str:
    """Mermaid source of the compiled graph (rendered in the Harness Lab)."""
    return get_graph().get_graph().draw_mermaid()
