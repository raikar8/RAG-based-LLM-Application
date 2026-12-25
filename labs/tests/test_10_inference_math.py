import math

LAB = "10_inference_math"


def test_llama_8b_kv_cache(lab):
    # Llama 3.1 8B: 32 layers, 8 KV heads, head dim 128, FP16
    assert lab.kv_bytes_per_token(32, 8, 128) == 128 * 1024, "128 KiB per token"
    gib = lab.kv_cache_bytes(32, 8, 128, tokens=128 * 1024) / 2**30
    assert math.isclose(gib, 16.0), "16 GiB at a 128K context"
    assert lab.kv_cache_bytes(32, 8, 128, tokens=8192, sequences=10) == 10 * 8192 * 131072


def test_kv_quantization_halves_memory(lab):
    assert lab.kv_bytes_per_token(32, 8, 128, bytes_per_value=1) == 64 * 1024


def test_decode_ceiling(lab):
    # 8B params at FP16 = 16e9 bytes read per token on a 3,350 GB/s H100
    assert math.isclose(lab.decode_ceiling_tps(3350, 16e9), 209.375)
    # Q4 on a laptop: ~4.9 GB per token at 80 GB/s
    assert 15 < lab.decode_ceiling_tps(80, 4.9e9) < 17


def test_prefill(lab):
    assert lab.prefill_seconds(2300, 50) == 46.0, "this laptop: ~50 prompt tokens/s, so 2,300 tokens take 46 s"


def test_speculative_expected_tokens(lab):
    assert math.isclose(lab.spec_expected_tokens(0.8, 4), (1 - 0.8**5) / 0.2)
    assert math.isclose(lab.spec_expected_tokens(0.0, 4), 1.0), "alpha 0: only the target's own token"
    assert lab.spec_expected_tokens(1.0, 4) == 5, "alpha 1: all gamma drafts plus one bonus token"


def test_speculative_speedup_and_best_gamma(lab):
    assert math.isclose(lab.spec_speedup(0.8, 4, 0.05), 3.3616 / 1.2, rel_tol=1e-4)
    assert lab.spec_speedup(0.3, 8, 0.2) < 1, "low acceptance + costly drafter: speculation makes things slower"
    g_hi, g_lo = lab.best_gamma(0.9, 0.05), lab.best_gamma(0.5, 0.05)
    assert g_hi > g_lo, "higher acceptance rates justify longer drafts"
    assert lab.best_gamma(0.8, 0.0, max_gamma=16) == 16, "a free drafter (n-gram lookup): longer is never worse"
