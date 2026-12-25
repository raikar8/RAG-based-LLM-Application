"""Lab 10: back-of-envelope inference maths every LLM engineer should be able to do on a whiteboard.

All memory in bytes unless stated. Bandwidth in GB/s means 1e9 bytes per second.
"""

from __future__ import annotations


def kv_bytes_per_token(layers: int, kv_heads: int, head_dim: int, bytes_per_value: float = 2) -> float:
    """2 (K and V) x layers x kv_heads x head_dim x bytes per value."""
    return 2 * layers * kv_heads * head_dim * bytes_per_value


def kv_cache_bytes(layers: int, kv_heads: int, head_dim: int, tokens: int, sequences: int = 1,
                   bytes_per_value: float = 2) -> float:
    return kv_bytes_per_token(layers, kv_heads, head_dim, bytes_per_value) * tokens * sequences


def decode_ceiling_tps(bandwidth_gbs: float, bytes_read_per_token: float) -> float:
    """Upper bound on batch-1 decode speed: bandwidth / bytes read per generated token."""
    return bandwidth_gbs * 1e9 / bytes_read_per_token


def prefill_seconds(prompt_tokens: int, prefill_tps: float) -> float:
    return prompt_tokens / prefill_tps


def spec_expected_tokens(alpha: float, gamma: int) -> float:
    """Expected tokens produced per target-model pass with acceptance rate alpha and draft length gamma:
    (1 - alpha**(gamma + 1)) / (1 - alpha). For alpha == 1 this is gamma + 1."""
    if alpha >= 1:
        return gamma + 1
    return (1 - alpha ** (gamma + 1)) / (1 - alpha)


def spec_speedup(alpha: float, gamma: int, c: float) -> float:
    """Wall-clock speedup when each draft token costs c target-passes: expected_tokens / (gamma * c + 1)."""
    return spec_expected_tokens(alpha, gamma) / (gamma * c + 1)


def best_gamma(alpha: float, c: float, max_gamma: int = 16) -> int:
    """The draft length in 1..max_gamma with the highest speedup (smallest gamma on ties)."""
    return max(range(1, max_gamma + 1), key=lambda g: (round(spec_speedup(alpha, g, c), 12), -g))
