"""Lab 09: block-wise weight quantization, the idea behind GGUF k-quants, GPTQ and AWQ group sizes.

Symmetric absmax quantization with one scale per block of `block` consecutive weights:
    qmax  = 2**(bits-1) - 1                       (e.g. 7 for 4-bit, 127 for 8-bit)
    scale = max(|w| in block) / qmax              (use 1.0 for an all-zero block)
    code  = clip(round(w / scale), -qmax, qmax)
    w_hat = code * scale
"""

from __future__ import annotations

import numpy as np


def quantize(w: np.ndarray, bits: int, block: int) -> tuple[np.ndarray, np.ndarray]:
    """Quantize a 1-D weight vector whose length is a multiple of `block`. Return (codes int8, scales float)
    with codes.shape == w.shape and scales.shape == (len(w) // block,)."""
    qmax = 2 ** (bits - 1) - 1
    blocks = w.reshape(-1, block)
    scales = np.max(np.abs(blocks), axis=1) / qmax
    scales = np.where(scales == 0, 1.0, scales)
    codes = np.clip(np.round(blocks / scales[:, None]), -qmax, qmax).astype(np.int8)
    return codes.reshape(w.shape), scales


def dequantize(codes: np.ndarray, scales: np.ndarray, block: int) -> np.ndarray:
    return (codes.reshape(-1, block).astype(float) * scales[:, None]).reshape(codes.shape)


def relative_error(w: np.ndarray, w_hat: np.ndarray) -> float:
    """RMS of the error divided by RMS of the weights."""
    return float(np.sqrt(np.mean((w - w_hat) ** 2)) / np.sqrt(np.mean(w ** 2)))


def bits_per_weight(bits: int, block: int, scale_bits: int = 16) -> float:
    """Storage cost including one FP16 scale per block."""
    return bits + scale_bits / block


def model_size_gb(params_billion: float, bits_per_w: float) -> float:
    """Weight memory in GB (1e9 bytes) for a model at the given bits per weight."""
    return params_billion * 1e9 * bits_per_w / 8 / 1e9
