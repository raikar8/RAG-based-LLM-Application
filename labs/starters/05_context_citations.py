"""Lab 05: the guide and sensor around generation: context packing (before) and citation checking (after).

pack_context mirrors this app's grade node: keep reranked passages above a relevance threshold, at most
top_k of them, within a token budget. check_citations is a computational sensor run on the answer.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_05_context_citations.py
"""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass
class Passage:
    id: str
    text: str
    score: float      # reranker relevance score, higher is better
    tokens: int


def pack_context(passages: list[Passage], threshold: float, top_k: int, budget: int) -> tuple[list[Passage], dict]:
    """Select passages for the prompt.

    1. Sort by score, highest first.  2. Drop passages with score < threshold.
    3. Walk the first top_k survivors; add each if it fits in the remaining token budget, otherwise skip it
       (count it as trimmed) and keep going. The very first passage is always kept, even if it alone exceeds
       the budget: an answer from one long passage beats no answer.
    Return (selected, info) with info = {"above_threshold": int, "trimmed": int, "tokens": int}.
    """
    # TODO: sort, filter by threshold, then walk the first top_k with the budget rule above.
    raise NotImplementedError("pack_context")


def label_passages(selected: list[Passage]) -> dict[str, Passage]:
    """Give the selected passages the labels the prompt uses: S1, S2, ... in order."""
    # TODO: return {'S1': first, 'S2': second, ...}
    raise NotImplementedError("label_passages")


ABSTAIN = "I couldn't find this in the selected sources."
_SENT = re.compile(r"(?<=[.!?])\s+")
_CITE = re.compile(r"\[(S\d+(?:\s*,\s*S\d+)*)\]")


def check_citations(answer: str, labels: set[str]) -> dict:
    """Check an answer against the citation rules.

    - The exact abstention sentence is valid and needs no citations.
    - Split the answer into sentences on whitespace after . ! or ?
    - A citation looks like [S1] or [S2, S4]. Each sentence must contain at least one.
    - Every cited label must exist in `labels` (no invented sources).
    Return {"ok": bool, "uncited": [sentence, ...], "unknown": sorted list of unknown labels}.
    """
    # TODO: handle ABSTAIN, split with _SENT, find citation groups with _CITE, collect problems.
    raise NotImplementedError("check_citations")