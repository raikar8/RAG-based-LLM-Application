"""Lab 05: the guide and sensor around generation: context packing (before) and citation checking (after).

pack_context mirrors this app's grade node: keep reranked passages above a relevance threshold, at most
top_k of them, within a token budget. check_citations is a computational sensor run on the answer.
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
    ranked = sorted(passages, key=lambda p: -p.score)
    relevant = [p for p in ranked if p.score >= threshold]
    selected: list[Passage] = []
    used = trimmed = 0
    for p in relevant[:top_k]:
        if selected and used + p.tokens > budget:
            trimmed += 1
            continue
        selected.append(p)
        used += p.tokens
    return selected, {"above_threshold": len(relevant), "trimmed": trimmed, "tokens": used}


def label_passages(selected: list[Passage]) -> dict[str, Passage]:
    """Give the selected passages the labels the prompt uses: S1, S2, ... in order."""
    return {f"S{i}": p for i, p in enumerate(selected, start=1)}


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
    text = answer.strip()
    if text == ABSTAIN:
        return {"ok": True, "uncited": [], "unknown": []}
    uncited, unknown = [], set()
    for s in (x for x in _SENT.split(text) if x.strip()):
        groups = _CITE.findall(s)
        if not groups:
            uncited.append(s)
        for g in groups:
            unknown |= {lab.strip() for lab in g.split(",")} - labels
    return {"ok": not uncited and not unknown, "uncited": uncited, "unknown": sorted(unknown)}
