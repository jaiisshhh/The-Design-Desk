"""Corrected version of the leaky bucket example (written for The Design Desk).

Based on implementations/python/rate_limiting/leaky_bucket.py from
awesome-system-design-resources by Ashish Pratap Singh (GPL-3.0). This file is also GPL-3.0.

What changed:
- The bucket drains at exactly `leak_rate`. Upstream reset `last_leak` to the current time
  whenever something leaked, throwing away the fractional remainder, so it drained more slowly
  than configured. Here `last_leak` advances only by the time the leaked requests account for.
- The bucket holds a count instead of a deque of timestamps that were never read.
- An empty bucket does not bank leak credit: whenever the bucket is empty after leaking,
  `last_leak` restarts at the current time, so a request arriving after a quiet spell drains
  a full 1/leak_rate later, not early.
- Time comes from an injectable clock that defaults to time.monotonic() (upstream used
  time.time(), which jumps when the system clock is adjusted), and the demo runs only under
  `if __name__ == "__main__":`.
"""
import time
from typing import Callable


class LeakyBucket:
    """Leaky bucket used as a meter: admit a request if the bucket, draining at leak_rate, has room."""

    def __init__(self, capacity: int, leak_rate: float, clock: Callable[[], float] = time.monotonic):
        self.capacity = capacity
        self.leak_rate = leak_rate  # requests per second
        self.clock = clock
        self.level = 0  # requests currently in the bucket
        self.last_leak = clock()

    def _leak(self, now: float) -> None:
        leaked = int((now - self.last_leak) * self.leak_rate)
        if leaked <= 0:
            return
        if leaked >= self.level:
            self.level = 0
            self.last_leak = now
        else:
            self.level -= leaked
            self.last_leak += leaked / self.leak_rate  # keep the fractional remainder

    def allow_request(self) -> bool:
        now = self.clock()
        self._leak(now)
        if self.level == 0:
            self.last_leak = now  # nothing to carry over: an idle bucket banks no credit
        if self.level < self.capacity:
            self.level += 1
            return True
        return False


if __name__ == "__main__":
    t = [0.0]
    bucket = LeakyBucket(capacity=5, leak_rate=1, clock=lambda: t[0])

    # A burst fills the bucket; the sixth request overflows.
    assert [bucket.allow_request() for _ in range(6)] == [True] * 5 + [False]

    # The fix: two checks 1.9 s apart cover 3.8 s, so 3 requests have leaked (not 2, as upstream
    # computes when it drops the 0.9 s remainder at each check).
    t[0] = 1.9
    assert bucket.allow_request() is True  # 1 leaked -> room for 1
    t[0] = 3.8
    assert bucket.level == 5
    assert bucket.allow_request() is True  # 3.8 s in total -> 3 leaked overall
    assert bucket.level == 5 - 3 + 2

    # An idle bucket empties completely and does not bank credit: after a long pause it takes
    # exactly a full burst, and the first slot frees only 1 s (1/leak_rate) later.
    t[0] = 100.0
    assert [bucket.allow_request() for _ in range(6)] == [True] * 5 + [False]
    t[0] = 100.5
    assert bucket.allow_request() is False
    t[0] = 101.0
    assert bucket.allow_request() is True

    # Credit is not banked even when the idle time is shorter than one leak interval.
    t[0] = 200.0
    small = LeakyBucket(capacity=1, leak_rate=1, clock=lambda: t[0])
    t[0] = 200.9  # idle for 0.9 s, less than one leak interval
    assert small.allow_request() is True
    t[0] = 201.0  # only 0.1 s later: the request must not have leaked yet
    assert small.allow_request() is False
    t[0] = 201.9  # a full second after it arrived, it has leaked
    assert small.allow_request() is True
    print("leaky bucket: all checks passed")
