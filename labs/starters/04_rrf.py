"""Lab 04: reciprocal rank fusion (RRF): how this app merges dense and BM25 results.

RRF score of a document = sum over the ranked lists that contain it of 1 / (k + rank), rank starting at 1.
It uses only positions, never raw scores, so lists on different scales (cosine vs BM25) combine safely.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_04_rrf.py
"""

from __future__ import annotations


def rrf(rank_lists: list[list[str]], k: int = 60) -> list[tuple[str, float]]:
    """Fuse ranked lists of document ids. Return (id, score) best first; ties broken by id (alphabetical).
    An id appearing twice in one list counts only at its first (best) position."""
    # TODO: accumulate 1 / (k + rank) per id (rank starts at 1), skipping repeats within a list,
    #       then sort by (-score, id).
    raise NotImplementedError("rrf")


def weighted_rrf(rank_lists: list[list[str]], weights: list[float], k: int = 60) -> list[tuple[str, float]]:
    """Like rrf, but each list's contributions are multiplied by its weight (trust the stronger retriever more)."""
    # TODO
    raise NotImplementedError("weighted_rrf")
