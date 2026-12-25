"""Lab 03: BM25 from scratch: the keyword half of hybrid search.

Documents and queries are already tokenized (lists of lowercase terms).
score(D, Q) = sum over query terms t of  idf(t) * tf * (k1 + 1) / (tf + k1 * (1 - b + b * |D| / avgdl))
idf(t) = ln(1 + (N - df + 0.5) / (df + 0.5))            (the Lucene / Elasticsearch variant: never negative)
tf is how often t occurs in D, |D| the document's length in tokens, avgdl the mean length, N the number of docs,
df the number of docs containing t. A query term repeated in the query counts once per occurrence.
"""

from __future__ import annotations

import math
from collections import Counter


def idf(term: str, docs: list[list[str]]) -> float:
    n = len(docs)
    df = sum(1 for d in docs if term in d)
    return math.log(1 + (n - df + 0.5) / (df + 0.5))


def bm25_scores(query: list[str], docs: list[list[str]], k1: float = 1.5, b: float = 0.75) -> list[float]:
    """Return one BM25 score per document, in document order."""
    avgdl = sum(len(d) for d in docs) / len(docs)
    idfs = {t: idf(t, docs) for t in set(query)}
    scores = []
    for d in docs:
        tf = Counter(d)
        s = 0.0
        for t in query:
            f = tf.get(t, 0)
            if f:
                s += idfs[t] * f * (k1 + 1) / (f + k1 * (1 - b + b * len(d) / avgdl))
        scores.append(s)
    return scores


def rank(query: list[str], docs: list[list[str]], k: int, **kw) -> list[int]:
    """Indices of the k highest-scoring documents (score > 0 only), best first; ties by index."""
    s = bm25_scores(query, docs, **kw)
    order = sorted((i for i in range(len(docs)) if s[i] > 0), key=lambda i: (-s[i], i))
    return order[:k]
