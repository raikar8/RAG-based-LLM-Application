"""Lab 09: block-wise weight quantization, the idea behind GGUF k-quants, GPTQ and AWQ group sizes.

Symmetric absmax quantization with one scale per block of `block` consecutive weights:
    qmax  = 2**(bits-1) - 1                       (e.g. 7 for 4-bit, 127 for 8-bit)
    scale = max(|w| in block) / qmax              (use 1.0 for an all-zero block)
    code  = clip(round(w / scale), -qmax, qmax)
    w_hat = code * scale
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_09_quantization.py
"""

from __future__ import annotations

import numpy as np


def quantize(w: np.ndarray, bits: int, block: int) -> tuple[np.ndarray, np.ndarray]:
    """Quantize a 1-D weight vector whose length is a multiple of `block`. Return (codes int8, scales float)
    with codes.shape == w.shape and scales.shape == (len(w) // block,)."""
    # TODO: reshape to (-1, block); per-block scales; round, clip, cast to int8; reshape back.
    raise NotImplementedError("quantize")


def dequantize(codes: np.ndarray, scales: np.ndarray, block: int) -> np.ndarray:
    # TODO
    raise NotImplementedError("dequantize")


def relative_error(w: np.ndarray, w_hat: np.ndarray) -> float:
    """RMS of the error divided by RMS of the weights."""
    # TODO
    raise NotImplementedError("relative_error")


def bits_per_weight(bits: int, block: int, scale_bits: int = 16) -> float:
    """Storage cost including one FP16 scale per block."""
    # TODO
    raise NotImplementedError("bits_per_weight")


def model_size_gb(params_billion: float, bits_per_w: float) -> float:
    """Weight memory in GB (1e9 bytes) for a model at the given bits per weight."""
    # TODO
    raise NotImplementedError("model_size_gb")
