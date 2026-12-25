"""Lab 03: BM25 from scratch: the keyword half of hybrid search.

Documents and queries are already tokenized (lists of lowercase terms).
score(D, Q) = sum over query terms t of  idf(t) * tf * (k1 + 1) / (tf + k1 * (1 - b + b * |D| / avgdl))
idf(t) = ln(1 + (N - df + 0.5) / (df + 0.5))            (the Lucene / Elasticsearch variant: never negative)
tf is how often t occurs in D, |D| the document's length in tokens, avgdl the mean length, N the number of docs,
df the number of docs containing t. A query term repeated in the query counts once per occurrence.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_03_bm25.py
"""

from __future__ import annotations

import math  # noqa: F401  (you will need math.log)
from collections import Counter  # noqa: F401  (handy for term frequencies)


def idf(term: str, docs: list[list[str]]) -> float:
    # TODO: count df, return ln(1 + (N - df + 0.5) / (df + 0.5))
    raise NotImplementedError("idf")


def bm25_scores(query: list[str], docs: list[list[str]], k1: float = 1.5, b: float = 0.75) -> list[float]:
    """Return one BM25 score per document, in document order."""
    # TODO: compute avgdl once, idf per query term once, then the formula for each document.
    raise NotImplementedError("bm25_scores")


def rank(query: list[str], docs: list[list[str]], k: int, **kw) -> list[int]:
    """Indices of the k highest-scoring documents (score > 0 only), best first; ties by index."""
    # TODO
    raise NotImplementedError("rank")
