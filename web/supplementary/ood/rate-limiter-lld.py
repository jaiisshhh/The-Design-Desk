"""Design a Rate Limiter (object-oriented, single process).

* RateLimitAlgorithm is a Strategy with four implementations: token bucket,
  fixed window, sliding window log and sliding window counter.
* RateLimiter keeps one algorithm instance per client key, created lazily by a
  factory callable, and protects each with a lock (thread safety).
* Time comes from an injectable Clock so tests are deterministic.
"""
from __future__ import annotations

import math
import threading
import time
from abc import ABC, abstractmethod
from collections import deque
from dataclasses import dataclass
from typing import Callable


class Clock(ABC):
    @abstractmethod
    def now(self) -> float:
        """Current time in seconds (monotonic)."""


class MonotonicClock(Clock):
    def now(self) -> float:
        return time.monotonic()      # never jumps backwards, unlike wall-clock time


class FakeClock(Clock):
    def __init__(self, start: float = 0.0) -> None:
        self.t = start

    def now(self) -> float:
        return self.t

    def advance(self, seconds: float) -> None:
        self.t += seconds


@dataclass(frozen=True)
class Decision:
    allowed: bool
    remaining: int          # requests left right now (best effort for window algorithms)
    retry_after: float      # seconds until a request could succeed; 0 when allowed


class RateLimitAlgorithm(ABC):
    """State for ONE client. Not thread-safe by itself; RateLimiter adds the lock."""

    @abstractmethod
    def try_acquire(self, now: float, cost: int = 1) -> Decision:
        """Consume `cost` units if allowed."""


def _check_window_params(limit: int, window: float) -> None:
    if limit <= 0 or window <= 0:
        raise ValueError("limit and window must be positive")


def _check_cost(cost: int, limit: int) -> None:
    if cost > limit:
        raise ValueError("cost exceeds the limit; it could never succeed")


class TokenBucket(RateLimitAlgorithm):
    """Holds up to `capacity` tokens, refilled continuously at `refill_rate` per second.
    Allows bursts up to capacity while enforcing the long-run average rate."""

    def __init__(self, capacity: int, refill_rate: float, now: float) -> None:
        if capacity <= 0 or refill_rate <= 0:
            raise ValueError("capacity and refill_rate must be positive")
        self.capacity = capacity
        self.refill_rate = refill_rate
        self.tokens = float(capacity)
        self.last = now

    def try_acquire(self, now: float, cost: int = 1) -> Decision:
        _check_cost(cost, self.capacity)
        # Lazy refill: no background timer, just credit the elapsed time.
        self.tokens = min(self.capacity, self.tokens + (now - self.last) * self.refill_rate)
        self.last = now
        if self.tokens >= cost:
            self.tokens -= cost
            return Decision(True, int(self.tokens), 0.0)
        return Decision(False, int(self.tokens), (cost - self.tokens) / self.refill_rate)


class FixedWindowCounter(RateLimitAlgorithm):
    """At most `limit` units per aligned window. Cheap, but allows up to 2x
    the limit across a window boundary."""

    def __init__(self, limit: int, window: float, now: float) -> None:
        _check_window_params(limit, window)
        self.limit = limit
        self.window = window
        self.window_start = math.floor(now / window) * window
        self.count = 0

    def try_acquire(self, now: float, cost: int = 1) -> Decision:
        _check_cost(cost, self.limit)
        start = math.floor(now / self.window) * self.window
        if start != self.window_start:
            self.window_start, self.count = start, 0
        if self.count + cost <= self.limit:
            self.count += cost
            return Decision(True, self.limit - self.count, 0.0)
        return Decision(False, self.limit - self.count, self.window_start + self.window - now)


class SlidingWindowLog(RateLimitAlgorithm):
    """Exact: remembers the timestamp of every accepted unit in the last window.
    Memory grows with the limit, which is its main cost."""

    def __init__(self, limit: int, window: float, now: float) -> None:
        _check_window_params(limit, window)
        self.limit = limit
        self.window = window
        self.log: deque[float] = deque()

    def try_acquire(self, now: float, cost: int = 1) -> Decision:
        _check_cost(cost, self.limit)      # also keeps the index below inside the log
        while self.log and self.log[0] <= now - self.window:
            self.log.popleft()
        if len(self.log) + cost <= self.limit:
            self.log.extend([now] * cost)
            return Decision(True, self.limit - len(self.log), 0.0)
        # Wait until enough old entries age out to make room for `cost`.
        index = len(self.log) + cost - self.limit - 1
        return Decision(False, self.limit - len(self.log), self.log[index] + self.window - now)


class SlidingWindowCounter(RateLimitAlgorithm):
    """Approximation using two fixed-window counters: the previous window's count
    is weighted by how much of it still overlaps the sliding window."""

    def __init__(self, limit: int, window: float, now: float) -> None:
        _check_window_params(limit, window)
        self.limit = limit
        self.window = window
        # Track windows by integer index: comparing float start times fails for
        # windows such as 0.1 (0.30000000000000004 - 0.2 != 0.1).
        self.current_index = math.floor(now / window)
        self.current = 0
        self.previous = 0

    @property
    def current_start(self) -> float:
        return self.current_index * self.window

    def _roll(self, now: float) -> None:
        index = math.floor(now / self.window)
        if index == self.current_index:
            return
        # If exactly one window passed, current becomes previous; otherwise both are stale.
        self.previous = self.current if index - self.current_index == 1 else 0
        self.current, self.current_index = 0, index

    def estimate(self, now: float) -> float:
        self._roll(now)
        overlap = 1 - (now - self.current_start) / self.window
        return self.previous * overlap + self.current

    def _retry_after(self, now: float, cost: int) -> float:
        """Earliest time the request would fit, assuming no other traffic meanwhile."""
        start, w, limit = self.current_start, self.window, self.limit
        if self.current + cost <= limit:
            # Fits once the previous window's weight has decayed enough
            # (previous > 0 here, otherwise the request would have been allowed).
            t = start + w * (1 - (limit - self.current - cost) / self.previous)
        else:
            # Wait for the next window, where this window's count becomes the
            # weighted `previous` and must decay in its turn.
            t = start + w
            if self.current:
                t += w * (1 - (limit - cost) / self.current)
        return max(0.0, t - now)

    def try_acquire(self, now: float, cost: int = 1) -> Decision:
        _check_cost(cost, self.limit)
        used = self.estimate(now)
        if used + cost <= self.limit:
            self.current += cost
            return Decision(True, int(self.limit - used - cost), 0.0)
        return Decision(False, max(0, int(self.limit - used)), self._retry_after(now, cost))


AlgorithmFactory = Callable[[float], RateLimitAlgorithm]


class RateLimiter:
    """Per-key limiter. The factory decides the algorithm and its parameters."""

    def __init__(self, factory: AlgorithmFactory, clock: Clock | None = None) -> None:
        self._factory = factory
        self._clock = clock or MonotonicClock()
        self._buckets: dict[str, tuple[threading.Lock, RateLimitAlgorithm]] = {}
        self._registry_lock = threading.Lock()

    def _entry(self, key: str) -> tuple[threading.Lock, RateLimitAlgorithm]:
        entry = self._buckets.get(key)
        if entry is None:
            with self._registry_lock:          # double-checked: create each key's state once
                entry = self._buckets.get(key)
                if entry is None:
                    entry = (threading.Lock(), self._factory(self._clock.now()))
                    self._buckets[key] = entry
        return entry

    def allow(self, key: str, cost: int = 1) -> Decision:
        if cost <= 0:
            raise ValueError("cost must be positive")
        lock, algorithm = self._entry(key)
        with lock:                             # read-modify-write must be atomic per key
            return algorithm.try_acquire(self._clock.now(), cost)

    def tracked_keys(self) -> int:
        return len(self._buckets)


def expect_raises(error: type[BaseException], action) -> None:
    """Test helper: fail unless `action()` raises `error`."""
    try:
        action()
    except error:
        return
    raise AssertionError(f"expected {error.__name__}")


if __name__ == "__main__":
    clock = FakeClock(1_000.0)

    # Token bucket: burst of 5, then 1 token every 0.5 s
    tb = RateLimiter(lambda now: TokenBucket(capacity=5, refill_rate=2.0, now=now), clock)
    assert all(tb.allow("alice").allowed for _ in range(5))
    denied = tb.allow("alice")
    assert not denied.allowed and abs(denied.retry_after - 0.5) < 1e-9
    assert tb.allow("bob").allowed                      # keys are independent
    clock.advance(0.5)
    assert tb.allow("alice").allowed and not tb.allow("alice").allowed
    clock.advance(100)                                  # refill is capped at capacity
    assert sum(tb.allow("alice").allowed for _ in range(10)) == 5
    clock.advance(1.0)
    assert tb.allow("alice", cost=2).allowed and not tb.allow("alice", cost=1).allowed
    expect_raises(ValueError, lambda: tb.allow("alice", cost=6))  # cost above capacity must raise

    # Fixed window: 3 per 10 s, and the boundary burst problem
    clock = FakeClock(100.0)
    fw = RateLimiter(lambda now: FixedWindowCounter(limit=3, window=10, now=now), clock)
    clock.advance(9)                                    # t = 109, end of window [100, 110)
    assert [fw.allow("k").allowed for _ in range(4)] == [True, True, True, False]
    assert fw.allow("k").retry_after == 1
    clock.advance(1)                                    # t = 110, new window
    assert [fw.allow("k").allowed for _ in range(3)] == [True, True, True]
    # 6 requests were accepted within ~1 second: 2x the limit.

    # Sliding window log: exact, no boundary burst
    clock = FakeClock(100.0)
    swl = RateLimiter(lambda now: SlidingWindowLog(limit=3, window=10, now=now), clock)
    clock.advance(9)
    assert [swl.allow("k").allowed for _ in range(3)] == [True, True, True]
    clock.advance(1)                                    # t = 110: old entries still in window
    d = swl.allow("k")
    assert not d.allowed and d.retry_after == 9
    clock.advance(9)                                    # t = 119: entries from 109 expire
    assert swl.allow("k").allowed

    # Sliding window counter: weighted estimate
    clock = FakeClock(0.0)
    swc = RateLimiter(lambda now: SlidingWindowCounter(limit=10, window=60, now=now), clock)
    for _ in range(10):
        assert swc.allow("k").allowed
    d = swc.allow("k")
    # Next window starts at 60 with previous = 10; 10 * (1 - 6/60) + 1 = 10 fits at t = 66.
    assert not d.allowed and abs(d.retry_after - 66) < 1e-9
    clock.advance(75)       # 15 s into the next window: estimate = 10 * 0.75 + 0 = 7.5
    assert [swc.allow("k").allowed for _ in range(2)] == [True, True]
    d = swc.allow("k")      # 7.5 + 2 + 1 > 10; fits once 10 * overlap <= 7, i.e. at t = 78
    assert not d.allowed and abs(d.retry_after - 3) < 1e-9
    clock.advance(d.retry_after + 1e-6)
    assert swc.allow("k").allowed
    clock.advance(120)      # two windows later: everything stale
    assert sum(swc.allow("k").allowed for _ in range(12)) == 10

    # Thread safety: 16 threads race for 100 tokens; exactly 100 win
    clock = FakeClock(0.0)
    shared = RateLimiter(lambda now: TokenBucket(capacity=100, refill_rate=0.001, now=now), clock)
    wins: list[bool] = []
    wins_lock = threading.Lock()

    def hammer() -> None:
        for _ in range(50):
            ok = shared.allow("hot-key").allowed
            with wins_lock:
                wins.append(ok)

    threads = [threading.Thread(target=hammer) for _ in range(16)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sum(wins) == 100 and len(wins) == 800 and shared.tracked_keys() == 1

    expect_raises(ValueError, lambda: shared.allow("x", cost=0))  # cost 0 must be rejected

    # Non-integer windows still carry the previous window over (integer window index)
    clock = FakeClock(0.25)
    short = RateLimiter(lambda now: SlidingWindowCounter(limit=4, window=0.1, now=now), clock)
    assert sum(short.allow("k").allowed for _ in range(5)) == 4
    clock.advance(0.13)     # t = 0.38, 80% into the next window: estimate = 4 * 0.2 = 0.8
    assert sum(short.allow("k").allowed for _ in range(5)) == 3   # the old float compare allowed 4

    # A cost above the limit can never succeed in any algorithm, so it is rejected up front
    for make in (lambda now: FixedWindowCounter(limit=3, window=10, now=now),
                 lambda now: SlidingWindowLog(limit=3, window=10, now=now),
                 lambda now: SlidingWindowCounter(limit=3, window=10, now=now)):
        expect_raises(ValueError, lambda: RateLimiter(make, FakeClock()).allow("k", cost=4))
    expect_raises(ValueError, lambda: SlidingWindowLog(limit=0, window=10, now=0.0))

    print("rate_limiter_lld: all assertions passed")
