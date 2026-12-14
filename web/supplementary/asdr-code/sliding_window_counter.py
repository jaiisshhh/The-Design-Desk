"""Corrected version of the sliding window counter example (written for The Design Desk).

Based on implementations/python/rate_limiting/sliding_window_counter.py from
awesome-system-design-resources by Ashish Pratap Singh (GPL-3.0). This file is also GPL-3.0.

What changed:
- When one or more whole fixed windows pass with no requests, the previous window's count is
  reset to 0. Upstream copied the count of the last *active* window, so a client that was busy
  long ago could be rejected after a quiet period.
- Time comes from an injectable clock that defaults to time.monotonic(), which never jumps
  when the system clock is adjusted (upstream used time.time()). The clock also makes the
  behaviour testable without sleeping.
- The demo runs only under `if __name__ == "__main__":`, so importing the class has no side effects.
"""
import time
from typing import Callable


class SlidingWindowCounter:
    """Approximate sliding window: weight the previous window by how much of it still overlaps."""

    def __init__(self, window_size: float, max_requests: int, clock: Callable[[], float] = time.monotonic):
        self.window_size = window_size
        self.max_requests = max_requests
        self.clock = clock
        self.current_window = clock() // window_size
        self.request_count = 0
        self.previous_count = 0

    def allow_request(self) -> bool:
        now = self.clock()
        window = now // self.window_size
        if window != self.current_window:
            # Only the window immediately before this one overlaps the sliding window.
            self.previous_count = self.request_count if window == self.current_window + 1 else 0
            self.request_count = 0
            self.current_window = window
        elapsed = (now % self.window_size) / self.window_size
        estimated = self.previous_count * (1 - elapsed) + self.request_count
        if estimated < self.max_requests:
            self.request_count += 1
            return True
        return False


if __name__ == "__main__":
    t = [0.0]
    limiter = SlidingWindowCounter(window_size=60, max_requests=5, clock=lambda: t[0])

    # Five requests fit in the first window; the sixth is rejected.
    assert [limiter.allow_request() for _ in range(6)] == [True] * 5 + [False]

    # Halfway through the next window, half of the previous 5 still counts (2.5), so 3 more fit.
    t[0] = 90.0
    assert [limiter.allow_request() for _ in range(4)] == [True, True, True, False]

    # The fix: after a gap of more than a whole window, nothing from the old window counts.
    # (Upstream would carry window 1's 3 requests into window 10 and allow only 2 here.)
    t[0] = 600.0  # window 10; the last active window was 1
    assert [limiter.allow_request() for _ in range(5)] == [True] * 5
    assert limiter.previous_count == 0
    print("sliding window counter: all checks passed")
