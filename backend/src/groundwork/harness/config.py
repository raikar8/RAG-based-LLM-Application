"""Per-request harness configuration.

Every harness component can be switched on/off per request, so the UI's Harness Lab can run the same
question through "naive RAG" and the "full harness" side by side, and the eval runner can ablate one
component at a time while holding the model fixed. That is the core experimental loop of harness
engineering: *every component is a hypothesis you can measure and remove*.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, Field

from groundwork.config import get_settings


class HarnessConfig(BaseModel):
    # Retrieval (tools)
    # closed_book=True skips retrieval entirely: the model answers from its own weights. Used as the
    # "why RAG at all?" baseline in evals and in the lab, never as a product mode.
    closed_book: bool = False
    retrieval_mode: Literal["hybrid", "dense", "sparse"] = "hybrid"
    # LLM query expansion before search: HyDE or multi-query (RAG-Fusion). See harness/search.py.
    query_expansion: Literal["none", "hyde", "multi_query"] = "none"
    candidates: int = Field(default_factory=lambda: get_settings().retrieve_candidates, ge=1, le=200)
    rrf_k: int = Field(default_factory=lambda: get_settings().rrf_k, ge=1, le=1000)
    rerank: bool = True
    rerank_model: str | None = None
    top_k: int = Field(default_factory=lambda: get_settings().rerank_top_k, ge=1, le=20)
    include_references: bool = False
    # Guides (feedforward controls)
    input_guards: bool = True
    condense_history: bool = True
    query_rewrite: Literal["off", "on_fail", "always"] = "on_fail"
    # Answer-prompt variant, for prompt A/B tests ("identify" adds a rule for matching papers by name).
    prompt_variant: Literal["default", "identify"] = "default"
    context_token_budget: int = Field(default_factory=lambda: get_settings().context_token_budget, ge=200)
    # Sensors (feedback controls)
    relevance_threshold: float = Field(default_factory=lambda: get_settings().relevance_threshold, ge=0, le=1)
    citation_check: bool = True
    grounding_check: bool = True
    output_guards: bool = True
    # Loop bounds
    max_retrieval_attempts: int = Field(default_factory=lambda: get_settings().max_retrieval_attempts, ge=1, le=4)
    max_generation_attempts: int = Field(default_factory=lambda: get_settings().max_generation_attempts, ge=1, le=3)


PRESETS: dict[str, dict] = {
    # No retrieval at all: what the model says from its training data alone (the "why RAG?" baseline).
    "closed_book": dict(
        closed_book=True,
        input_guards=False,
        condense_history=False,
        query_rewrite="off",
        citation_check=False,
        grounding_check=False,
        output_guards=False,
        max_retrieval_attempts=1,
        max_generation_attempts=1,
    ),
    # One retrieval, one generation, no checks: the baseline every component must beat.
    "naive": dict(
        retrieval_mode="dense",
        rerank=False,
        input_guards=False,
        condense_history=False,
        query_rewrite="off",
        citation_check=False,
        grounding_check=False,
        output_guards=False,
        max_retrieval_attempts=1,
        max_generation_attempts=1,
        relevance_threshold=0.0,
    ),
    # Better retrieval only (hybrid + rerank), still single pass and unchecked.
    "retrieval": dict(
        input_guards=False,
        query_rewrite="off",
        citation_check=False,
        grounding_check=False,
        output_guards=False,
        max_retrieval_attempts=1,
        max_generation_attempts=1,
    ),
    # Everything on: the production harness.
    "full": {},
    # Full harness but fast: skips the slow LLM-based steps (useful on CPU-only machines).
    "fast": dict(query_rewrite="off", max_generation_attempts=1, output_guards=False),
}


def preset(name: str, **overrides) -> HarnessConfig:
    return HarnessConfig(**{**PRESETS.get(name, {}), **overrides})


@dataclass
class HarnessContext:
    """Runtime context handed to the LangGraph run (not part of the checkpointed state)."""

    notebook_id: str
    source_ids: list[str] | None
    config: HarnessConfig
    source_titles: dict[str, str] = field(default_factory=dict)
    source_guides: dict[str, str] = field(default_factory=dict)  # for overview questions
    history: list[dict] = field(default_factory=list)  # [{"role", "content"}], oldest first
