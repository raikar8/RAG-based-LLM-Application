import pytest

LAB = "08_retries"


def flaky(lab, failures, exc=None, value="ok"):
    """fn that raises `exc` (TransientError by default) the first `failures` times, then returns value."""
    state = {"n": 0}
    def fn():
        state["n"] += 1
        if state["n"] <= failures:
            raise (exc or lab.TransientError)("boom")
        return value
    fn.state = state
    return fn


def test_succeeds_after_transient_failures(lab):
    waits = []
    fn = flaky(lab, 2)
    assert lab.call_with_retries(fn, retries=3, base_delay=0.5, sleep=waits.append) == "ok"
    assert waits == [0.5, 1.0], "exponential backoff: base, 2*base, ..."
    assert fn.state["n"] == 3


def test_backoff_is_capped(lab):
    waits = []
    lab.call_with_retries(flaky(lab, 5), retries=5, base_delay=1.0, max_delay=4.0, sleep=waits.append)
    assert waits == [1.0, 2.0, 4.0, 4.0, 4.0]


def test_gives_up_and_reraises(lab):
    fn = flaky(lab, 10)
    with pytest.raises(lab.TransientError):
        lab.call_with_retries(fn, retries=2, sleep=lambda s: None)
    assert fn.state["n"] == 3, "1 attempt + 2 retries, then stop"


def test_permanent_errors_are_not_retried(lab):
    fn = flaky(lab, 1, exc=lab.PermanentError)
    with pytest.raises(lab.PermanentError):
        lab.call_with_retries(fn, retries=5, sleep=lambda s: None)
    assert fn.state["n"] == 1, "a 400-style error will fail again with the same input: don't retry it"


class Clock:
    def __init__(self):
        self.t = 0.0
    def __call__(self):
        return self.t


def boom():
    raise RuntimeError("down")


def test_breaker_opens_after_threshold_and_fails_fast(lab):
    clock = Clock()
    cb = lab.CircuitBreaker(threshold=3, cooldown=30, clock=clock)
    for _ in range(3):
        with pytest.raises(RuntimeError):
            cb.call(boom)
    assert cb.state == "open"
    calls = []
    with pytest.raises(lab.CircuitOpenError):
        cb.call(lambda: calls.append(1))
    assert calls == [], "an open circuit must not call the dependency at all"


def test_breaker_half_open_then_closes_on_success(lab):
    clock = Clock()
    cb = lab.CircuitBreaker(threshold=2, cooldown=30, clock=clock)
    for _ in range(2):
        with pytest.raises(RuntimeError):
            cb.call(boom)
    clock.t = 31
    assert cb.call(lambda: "recovered") == "recovered"
    assert cb.state == "closed" and cb.failures == 0


def test_breaker_reopens_if_trial_fails(lab):
    clock = Clock()
    cb = lab.CircuitBreaker(threshold=2, cooldown=30, clock=clock)
    for _ in range(2):
        with pytest.raises(RuntimeError):
            cb.call(boom)
    clock.t = 31
    with pytest.raises(RuntimeError):
        cb.call(boom)
    assert cb.state == "open", "a failed half-open trial re-opens immediately"
    clock.t = 40
    with pytest.raises(lab.CircuitOpenError):
        cb.call(lambda: "x")
    assert cb.opened_at == 31, "the cooldown restarts from the failed trial"


def test_success_resets_consecutive_failures(lab):
    cb = lab.CircuitBreaker(threshold=2, cooldown=30, clock=Clock())
    with pytest.raises(RuntimeError):
        cb.call(boom)
    cb.call(lambda: "ok")
    with pytest.raises(RuntimeError):
        cb.call(boom)
    assert cb.state == "closed", "failures must be consecutive to trip the breaker"


def test_fallback_chain(lab):
    assert lab.with_fallback(lambda: "big", [lambda: "small"]) == ("big", 0)
    assert lab.with_fallback(boom, [boom, lambda: "cached"]) == ("cached", 2)
    with pytest.raises(RuntimeError):
        lab.with_fallback(boom, [boom])
