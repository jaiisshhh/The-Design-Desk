"""Corrected version of the least response time example (written for The Design Desk).

Based on implementations/python/load_balancing_algorithms/least_response_time.py from
awesome-system-design-resources by Ashish Pratap Singh (GPL-3.0). This file is also GPL-3.0.

What changed:
- One slow response can no longer starve a server for good. Upstream kept only the last sample,
  and a server is measured only when chosen, so a server with one bad sample was never picked
  again. Here a server's estimate decays toward zero while it is not being measured (half-life
  `decay_seconds`), so idle servers are retried and get a fresh measurement.
- Response times are smoothed with an exponentially weighted moving average (EWMA) instead of
  trusting a single sample, so one outlier does not swing the choice.
- The score also counts requests in flight (`estimate * (in_flight + 1)`), so a fast server that
  is already busy does not receive every new request, as in common "least time" balancers.
- Servers are tracked in a dict (upstream looked them up with list.index on every update), time
  comes from an injectable clock (default time.monotonic()), and the demo runs only under
  `if __name__ == "__main__":`.
"""
import time
from typing import Callable


class LeastResponseTime:
    def __init__(self, servers, alpha: float = 0.3, decay_seconds: float = 10.0,
                 clock: Callable[[], float] = time.monotonic):
        self.alpha = alpha  # weight of the newest sample in the EWMA
        self.decay_seconds = decay_seconds
        self.clock = clock
        now = clock()
        # Unmeasured servers start at 0, so each is tried before any is preferred.
        self.stats = {s: {"ewma": 0.0, "updated": now, "in_flight": 0} for s in servers}

    def estimate(self, server) -> float:
        st = self.stats[server]
        age = self.clock() - st["updated"]
        return st["ewma"] * 0.5 ** (age / self.decay_seconds)

    def get_next_server(self):
        server = min(self.stats, key=lambda s: self.estimate(s) * (self.stats[s]["in_flight"] + 1))
        self.stats[server]["in_flight"] += 1
        return server

    def record_response(self, server, response_time: float) -> None:
        st = self.stats[server]
        st["in_flight"] = max(0, st["in_flight"] - 1)
        current = self.estimate(server)
        st["ewma"] = response_time if current == 0 else self.alpha * response_time + (1 - self.alpha) * current
        st["updated"] = self.clock()


if __name__ == "__main__":
    t = [0.0]
    lb = LeastResponseTime(["A", "B"], decay_seconds=10, clock=lambda: t[0])

    # Both start unmeasured; A has one very slow response, B a fast one.
    a = lb.get_next_server(); lb.record_response(a, 1.0)
    b = lb.get_next_server(); lb.record_response(b, 0.1)
    assert (a, b) == ("A", "B")

    # B is preferred while A's bad sample is fresh.
    for _ in range(5):
        t[0] += 1
        s = lb.get_next_server(); lb.record_response(s, 0.1)
        assert s == "B"

    # The fix: A's estimate decays while it is idle, so it is eventually retried (upstream never would).
    retried = False
    for _ in range(60):
        t[0] += 1
        s = lb.get_next_server(); lb.record_response(s, 0.1)
        retried = retried or s == "A"
    assert retried

    # In-flight requests count: with B busy, a new request goes to A even though B is faster.
    lb2 = LeastResponseTime(["A", "B"], clock=lambda: t[0])
    lb2.stats["A"]["ewma"], lb2.stats["B"]["ewma"] = 0.3, 0.1
    for _ in range(3):
        lb2.stats["B"]["in_flight"] += 1
    assert lb2.get_next_server() == "A"
    print("least response time: all checks passed")
