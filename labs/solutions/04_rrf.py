"""Lab 04: reciprocal rank fusion (RRF): how this app merges dense and BM25 results.

RRF score of a document = sum over the ranked lists that contain it of 1 / (k + rank), rank starting at 1.
It uses only positions, never raw scores, so lists on different scales (cosine vs BM25) combine safely.
"""

from __future__ import annotations


def rrf(rank_lists: list[list[str]], k: int = 60) -> list[tuple[str, float]]:
    """Fuse ranked lists of document ids. Return (id, score) best first; ties broken by id (alphabetical).
    An id appearing twice in one list counts only at its first (best) position."""
    scores: dict[str, float] = {}
    for lst in rank_lists:
        seen: set[str] = set()
        for r, doc in enumerate(lst, start=1):
            if doc in seen:
                continue
            seen.add(doc)
            scores[doc] = scores.get(doc, 0.0) + 1.0 / (k + r)
    return sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))


def weighted_rrf(rank_lists: list[list[str]], weights: list[float], k: int = 60) -> list[tuple[str, float]]:
    """Like rrf, but each list's contributions are multiplied by its weight (trust the stronger retriever more)."""
    scores: dict[str, float] = {}
    for lst, w in zip(rank_lists, weights, strict=True):
        seen: set[str] = set()
        for r, doc in enumerate(lst, start=1):
            if doc in seen:
                continue
            seen.add(doc)
            scores[doc] = scores.get(doc, 0.0) + w / (k + r)
    return sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))
