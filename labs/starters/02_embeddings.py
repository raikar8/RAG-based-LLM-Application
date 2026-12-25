"""Lab 02: vector search by hand: cosine top-k, Matryoshka truncation and int8 quantization.

`docs` is a (n_docs, dim) float array of embeddings; `query` is a (dim,) array.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_02_embeddings.py
"""

from __future__ import annotations

import numpy as np


def normalize(x: np.ndarray) -> np.ndarray:
    """Scale every row (or a single vector) to unit L2 length. Leave all-zero rows as zeros."""
    # TODO: divide by np.linalg.norm(x, axis=-1, keepdims=True), avoiding division by zero.
    raise NotImplementedError("normalize")


def top_k(query: np.ndarray, docs: np.ndarray, k: int) -> list[tuple[int, float]]:
    """Return the k most similar docs by cosine similarity as (index, score), best first.
    Break exact ties by the smaller index."""
    # TODO: cosine = normalize(docs) @ normalize(query); sort by (-score, index); take k.
    raise NotImplementedError("top_k")


def truncate(x: np.ndarray, dims: int) -> np.ndarray:
    """Matryoshka-style truncation: keep the first `dims` dimensions, then re-normalise."""
    # TODO
    raise NotImplementedError("truncate")


def quantize_int8(x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric per-row int8 quantization. Returns (codes as int8, one float scale per row).
    scale = max|row| / 127; code = round(value / scale). A zero row gets scale 1."""
    # TODO: x = np.atleast_2d(x); compute per-row scales; round, clip to [-127, 127], cast to int8.
    raise NotImplementedError("quantize_int8")


def dequantize_int8(codes: np.ndarray, scale: np.ndarray) -> np.ndarray:
    """Inverse of quantize_int8 (approximately): codes * scale, as float."""
    # TODO
    raise NotImplementedError("dequantize_int8")


def recall_at_k(exact: list[int], approx: list[int]) -> float:
    """Fraction of the exact top-k indices that also appear in the approximate top-k."""
    # TODO
    raise NotImplementedError("recall_at_k")
