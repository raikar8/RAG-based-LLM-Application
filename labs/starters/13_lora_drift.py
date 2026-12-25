"""Lab 13: two production staples: LoRA arithmetic (adaptation) and drift detection (monitoring).

Part A, LoRA: instead of updating a (d_out, d_in) weight W, train B (d_out, r) and A (r, d_in) and use
    W' = W + (alpha / r) * B @ A          B starts at zero, so W' == W before training.
Part B, drift: compare a feature's recent distribution with a reference window using the Population
Stability Index and the two-sample Kolmogorov-Smirnov statistic.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_13_lora_drift.py
"""

from __future__ import annotations

import numpy as np  # noqa: F401

# ---------- Part A: LoRA ----------

def lora_init(d_out: int, d_in: int, r: int, seed: int = 0) -> tuple[np.ndarray, np.ndarray]:
    """Return (B, A): B is zeros (d_out, r); A is Gaussian (r, d_in) with std 1/r, from np.random.default_rng(seed)."""
    raise NotImplementedError("lora_init")  # TODO


def lora_forward(x: np.ndarray, W: np.ndarray, B: np.ndarray, A: np.ndarray, alpha: float) -> np.ndarray:
    """y = x @ W.T + (alpha / r) * x @ A.T @ B.T, for a batch x of shape (n, d_in). Never form B @ A here:
    the low-rank path costs r * (d_in + d_out) per row instead of d_in * d_out."""
    raise NotImplementedError("lora_forward")  # TODO


def lora_merge(W: np.ndarray, B: np.ndarray, A: np.ndarray, alpha: float) -> np.ndarray:
    """Fold the adapter into the weight for zero-overhead serving: W + (alpha / r) * B @ A."""
    raise NotImplementedError("lora_merge")  # TODO


def lora_params(d_out: int, d_in: int, r: int) -> int:
    """Trainable parameters of one LoRA adapter."""
    raise NotImplementedError("lora_params")  # TODO


# ---------- Part B: drift ----------

def psi(reference: np.ndarray, current: np.ndarray, bins: int = 10, eps: float = 1e-4) -> float:
    """Population Stability Index. Bin edges are the reference's quantiles (0, 1/bins, ..., 1), with the outer
    edges widened to -inf / +inf so every current value lands in a bin. With p = reference share and q = current
    share per bin (each floored at eps): PSI = sum((q - p) * ln(q / p)).
    Rule of thumb: < 0.1 stable, 0.1-0.25 moderate shift, > 0.25 major shift."""
    raise NotImplementedError("psi")  # TODO


def ks_statistic(a: np.ndarray, b: np.ndarray) -> float:
    """Largest vertical gap between the two empirical CDFs, evaluated at every observed value."""
    raise NotImplementedError("ks_statistic")  # TODO


def drift_alert(reference: np.ndarray, current: np.ndarray, psi_threshold: float = 0.25) -> dict:
    """Return {"psi": float, "ks": float, "drift": bool}; drift is True when psi > psi_threshold."""
    raise NotImplementedError("drift_alert")  # TODO
