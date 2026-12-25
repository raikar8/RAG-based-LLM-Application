"""Lab 01: attention and RoPE from scratch (NumPy only).

You will implement the three operations at the heart of every modern LLM layer:
  1. a numerically stable softmax,
  2. scaled dot-product attention with an optional causal mask,
  3. rotary position embedding (RoPE) for queries and keys.

Shapes: q, k, v are (seq_len, d). Positions are integer token indices.
"""

from __future__ import annotations

import numpy as np


def softmax(x: np.ndarray, axis: int = -1) -> np.ndarray:
    """Softmax along `axis`. Subtract the max first so large logits don't overflow to inf."""
    z = x - np.max(x, axis=axis, keepdims=True)
    e = np.exp(z)
    return e / np.sum(e, axis=axis, keepdims=True)


def attention(q: np.ndarray, k: np.ndarray, v: np.ndarray, causal: bool = False) -> tuple[np.ndarray, np.ndarray]:
    """Return (output, weights) for softmax(q kᵀ / sqrt(d)) v.

    With causal=True, position i may only attend to positions <= i: set the scores of future
    positions to -inf before the softmax, so their weights become exactly 0.
    """
    d = q.shape[-1]
    scores = q @ k.T / np.sqrt(d)
    if causal:
        n = scores.shape[0]
        future = np.triu(np.ones((n, k.shape[0]), dtype=bool), k=1)
        scores = np.where(future, -np.inf, scores)
    weights = softmax(scores, axis=-1)
    return weights @ v, weights


def rope(x: np.ndarray, positions: np.ndarray, base: float = 10000.0) -> np.ndarray:
    """Rotate each consecutive pair of dimensions (0,1), (2,3), ... of every row of x.

    Pair i uses frequency theta_i = base ** (-2i / d); the row at position p is rotated by p * theta_i:
        x'[2i]   = x[2i] * cos(a) - x[2i+1] * sin(a)
        x'[2i+1] = x[2i] * sin(a) + x[2i+1] * cos(a)       with a = p * theta_i
    d must be even.
    """
    d = x.shape[-1]
    i = np.arange(d // 2)
    theta = base ** (-2 * i / d)
    ang = np.asarray(positions, dtype=float)[:, None] * theta[None, :]
    cos, sin = np.cos(ang), np.sin(ang)
    x1, x2 = x[:, 0::2], x[:, 1::2]
    out = np.empty_like(x, dtype=float)
    out[:, 0::2] = x1 * cos - x2 * sin
    out[:, 1::2] = x1 * sin + x2 * cos
    return out
