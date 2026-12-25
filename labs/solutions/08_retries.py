"""Lab 08: retries with exponential backoff, and a circuit breaker: classic reliability for LLM calls.

Time is injected (`sleep`, `clock`) so the behaviour is testable without real waiting.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any


class TransientError(Exception):
    """Worth retrying: rate limit (429), server error (5xx), timeout."""


class PermanentError(Exception):
    """Not worth retrying with the same input: bad request (400), auth failure, validation error."""


def call_with_retries(fn: Callable[[], Any], *, retries: int = 3, base_delay: float = 0.5, max_delay: float = 8.0,
                      sleep: Callable[[float], None]) -> Any:
    """Call fn(); on TransientError wait and try again, up to `retries` extra attempts.

    Wait before retry i (i = 0, 1, 2, ...) is min(max_delay, base_delay * 2**i). (Production code adds random
    "full jitter", uniform(0, that), so clients don't retry in lockstep; it's left out here to keep tests exact.)
    PermanentError is re-raised immediately, without retrying. After the last failed attempt, re-raise.
    """
    for i in range(retries + 1):
        try:
            return fn()
        except PermanentError:
            raise
        except TransientError:
            if i == retries:
                raise
            sleep(min(max_delay, base_delay * 2 ** i))
    raise AssertionError("unreachable")


class CircuitOpenError(Exception):
    """Raised instead of calling a dependency that is known to be failing."""


class CircuitBreaker:
    """closed: calls pass through; `threshold` consecutive failures -> open.
    open: calls fail fast with CircuitOpenError until `cooldown` seconds have passed -> half_open.
    half_open: let ONE trial call through; success -> closed (failure count reset); failure -> open again
    (cooldown restarts). Any success in closed state resets the consecutive-failure count."""

    def __init__(self, threshold: int, cooldown: float, clock: Callable[[], float]):
        self.threshold, self.cooldown, self.clock = threshold, cooldown, clock
        self.state = "closed"
        self.failures = 0
        self.opened_at = 0.0

    def call(self, fn: Callable[[], Any]) -> Any:
        if self.state == "open":
            if self.clock() - self.opened_at >= self.cooldown:
                self.state = "half_open"
            else:
                raise CircuitOpenError("circuit open: failing fast")
        try:
            result = fn()
        except Exception:
            self._fail()
            raise
        self.state, self.failures = "closed", 0
        return result

    def _fail(self) -> None:
        self.failures += 1
        if self.state == "half_open" or self.failures >= self.threshold:
            self.state, self.opened_at = "open", self.clock()


def with_fallback(primary: Callable[[], Any], fallbacks: list[Callable[[], Any]]) -> tuple[Any, int]:
    """Try primary, then each fallback in order, until one succeeds. Return (result, index of the one that
    worked: 0 = primary, 1 = first fallback, ...). If all fail, re-raise the last error."""
    chain = [primary, *fallbacks]
    for i, f in enumerate(chain):
        try:
            return f(), i
        except Exception:
            if i == len(chain) - 1:
                raise
    raise AssertionError("unreachable")
