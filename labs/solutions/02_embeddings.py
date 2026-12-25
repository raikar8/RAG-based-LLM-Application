"""Lab 02: vector search by hand: cosine top-k, Matryoshka truncation and int8 quantization.

`docs` is a (n_docs, dim) float array of embeddings; `query` is a (dim,) array.
"""

from __future__ import annotations

import numpy as np


def normalize(x: np.ndarray) -> np.ndarray:
    """Scale every row (or a single vector) to unit L2 length. Leave all-zero rows as zeros."""
    norms = np.linalg.norm(x, axis=-1, keepdims=True)
    return np.where(norms == 0, 0.0, x / np.where(norms == 0, 1.0, norms))


def top_k(query: np.ndarray, docs: np.ndarray, k: int) -> list[tuple[int, float]]:
    """Return the k most similar docs by cosine similarity as (index, score), best first.
    Break exact ties by the smaller index."""
    sims = normalize(docs) @ normalize(query)
    order = sorted(range(len(sims)), key=lambda i: (-sims[i], i))[:k]
    return [(i, float(sims[i])) for i in order]


def truncate(x: np.ndarray, dims: int) -> np.ndarray:
    """Matryoshka-style truncation: keep the first `dims` dimensions, then re-normalise."""
    return normalize(x[..., :dims])


def quantize_int8(x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric per-row int8 quantization. Returns (codes as int8, one float scale per row).
    scale = max|row| / 127; code = round(value / scale). A zero row gets scale 1."""
    x = np.atleast_2d(x)
    scale = np.max(np.abs(x), axis=1) / 127.0
    scale = np.where(scale == 0, 1.0, scale)
    codes = np.clip(np.round(x / scale[:, None]), -127, 127).astype(np.int8)
    return codes, scale


def dequantize_int8(codes: np.ndarray, scale: np.ndarray) -> np.ndarray:
    """Inverse of quantize_int8 (approximately): codes * scale, as float."""
    return codes.astype(float) * scale[:, None]


def recall_at_k(exact: list[int], approx: list[int]) -> float:
    """Fraction of the exact top-k indices that also appear in the approximate top-k."""
    return len(set(exact) & set(approx)) / len(exact) if exact else 1.0
