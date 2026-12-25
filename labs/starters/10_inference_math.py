"""Lab 10: back-of-envelope inference maths every LLM engineer should be able to do on a whiteboard.

All memory in bytes unless stated. Bandwidth in GB/s means 1e9 bytes per second.
Run the checks from the app, or: LAB_TARGET=workspace pytest labs/tests/test_10_inference_math.py
"""

from __future__ import annotations


def kv_bytes_per_token(layers: int, kv_heads: int, head_dim: int, bytes_per_value: float = 2) -> float:
    """2 (K and V) x layers x kv_heads x head_dim x bytes per value."""
    raise NotImplementedError("kv_bytes_per_token")  # TODO


def kv_cache_bytes(layers: int, kv_heads: int, head_dim: int, tokens: int, sequences: int = 1,
                   bytes_per_value: float = 2) -> float:
    raise NotImplementedError("kv_cache_bytes")  # TODO


def decode_ceiling_tps(bandwidth_gbs: float, bytes_read_per_token: float) -> float:
    """Upper bound on batch-1 decode speed: bandwidth / bytes read per generated token."""
    raise NotImplementedError("decode_ceiling_tps")  # TODO


def prefill_seconds(prompt_tokens: int, prefill_tps: float) -> float:
    raise NotImplementedError("prefill_seconds")  # TODO


def spec_expected_tokens(alpha: float, gamma: int) -> float:
    """Expected tokens produced per target-model pass with acceptance rate alpha and draft length gamma:
    (1 - alpha**(gamma + 1)) / (1 - alpha). For alpha == 1 this is gamma + 1."""
    raise NotImplementedError("spec_expected_tokens")  # TODO


def spec_speedup(alpha: float, gamma: int, c: float) -> float:
    """Wall-clock speedup when each draft token costs c target-passes: expected_tokens / (gamma * c + 1)."""
    raise NotImplementedError("spec_speedup")  # TODO


def best_gamma(alpha: float, c: float, max_gamma: int = 16) -> int:
    """The draft length in 1..max_gamma with the highest speedup (smallest gamma on ties)."""
    raise NotImplementedError("best_gamma")  # TODO
