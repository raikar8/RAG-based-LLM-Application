import numpy as np

LAB = "09_quantization"
rng = np.random.default_rng(3)
W = rng.normal(0, 0.02, size=4096)


def roundtrip(lab, w, bits, block):
    codes, scales = lab.quantize(w, bits, block)
    return codes, scales, lab.dequantize(codes, scales, block)


def test_shapes_and_code_range(lab):
    codes, scales, _ = roundtrip(lab, W, 4, 32)
    assert codes.shape == W.shape and scales.shape == (4096 // 32,)
    assert codes.dtype == np.int8 and codes.max() <= 7 and codes.min() >= -7, "4-bit symmetric codes lie in [-7, 7]"


def test_error_is_at_most_half_a_step(lab):
    _, scales, w_hat = roundtrip(lab, W, 4, 32)
    step = np.repeat(scales, 32)
    assert np.all(np.abs(W - w_hat) <= step / 2 + 1e-12)


def test_more_bits_less_error(lab):
    errs = [lab.relative_error(W, roundtrip(lab, W, b, 64)[2]) for b in (2, 3, 4, 8)]
    assert errs == sorted(errs, reverse=True), f"error must fall as bits rise, got {errs}"
    assert errs[-1] < 0.01, "8-bit should be nearly lossless"


def test_small_blocks_contain_outliers(lab):
    w = W.copy()
    w[[10, 2000]] = 0.5  # two outliers 25x the typical weight
    whole = lab.relative_error(w, roundtrip(lab, w, 4, 4096)[2])
    blocked = lab.relative_error(w, roundtrip(lab, w, 4, 32)[2])
    assert blocked < whole / 2, "one scale for the whole tensor lets outliers crush every other weight"


def test_zero_block_is_safe(lab):
    _, _, w_hat = roundtrip(lab, np.zeros(64), 4, 32)
    assert np.all(w_hat == 0) and np.all(np.isfinite(w_hat))


def test_storage_arithmetic(lab):
    assert lab.bits_per_weight(4, 32) == 4.5, "4 bits + a 16-bit scale shared by 32 weights"
    assert abs(lab.model_size_gb(8.0, 16) - 16.0) < 1e-9
    assert abs(lab.model_size_gb(8.0, 4.5) - 4.5) < 1e-9
