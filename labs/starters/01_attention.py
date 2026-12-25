"""Lab 01: attention and RoPE from scratch (NumPy only).

You will implement the three operations at the heart of every modern LLM layer:
  1. a numerically stable softmax,
  2. scaled dot-product attention with an optional causal mask,
  3. rotary position embedding (RoPE) for queries and keys.

Shapes: q, k, v are (seq_len, d). Positions are integer token indices.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_01_attention.py
"""

from __future__ import annotations

import numpy as np


def softmax(x: np.ndarray, axis: int = -1) -> np.ndarray:
    """Softmax along `axis`. Subtract the max first so large logits don't overflow to inf."""
    # TODO: subtract the max along `axis` (keepdims=True), exponentiate, divide by the sum.
    raise NotImplementedError("softmax")


def attention(q: np.ndarray, k: np.ndarray, v: np.ndarray, causal: bool = False) -> tuple[np.ndarray, np.ndarray]:
    """Return (output, weights) for softmax(q kᵀ / sqrt(d)) v.

    With causal=True, position i may only attend to positions <= i: set the scores of future
    positions to -inf before the softmax, so their weights become exactly 0.
    """
    # TODO 1: scores = q @ k.T / sqrt(d), where d = q.shape[-1]
    # TODO 2: if causal, mask the strict upper triangle with -inf (hint: np.triu(..., k=1))
    # TODO 3: weights = softmax(scores, axis=-1); return weights @ v, weights
    raise NotImplementedError("attention")


def rope(x: np.ndarray, positions: np.ndarray, base: float = 10000.0) -> np.ndarray:
    """Rotate each consecutive pair of dimensions (0,1), (2,3), ... of every row of x.

    Pair i uses frequency theta_i = base ** (-2i / d); the row at position p is rotated by p * theta_i:
        x'[2i]   = x[2i] * cos(a) - x[2i+1] * sin(a)
        x'[2i+1] = x[2i] * sin(a) + x[2i+1] * cos(a)       with a = p * theta_i
    d must be even.
    """
    # TODO: compute theta (shape d/2), angles = positions[:, None] * theta[None, :],
    #       then rotate the even (x[:, 0::2]) and odd (x[:, 1::2]) columns as above.
    raise NotImplementedError("rope")
