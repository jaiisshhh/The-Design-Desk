"""Corrected version of the least response time example (written for The Design Desk).

Based on implementations/python/load_balancing_algorithms/least_response_time.py from
awesome-system-design-resources by Ashish Pratap Singh (GPL-3.0). This file is also GPL-3.0.

What changed:
- One slow response can no longer starve a server for good. Upstream kept only the last sample,
  and a server is measured only when chosen, so a server with one bad sample was never picked
  again. Here a server's estimate decays toward zero while it is not being measured (half-life
  `decay_seconds`), so idle servers are retried and get a fresh measurement.
- Response times are smoothed with an exponentially weighted moving average (EWMA) of the
  measured samples instead of trusting a single sample, so one outlier does not swing the
  choice. The decay above is applied only when choosing a server, never stored, so a retried
  server's average is not dragged down by its idle time.
- The score also counts requests in flight (`estimate * (in_flight + 1)`, ties broken by the
  in-flight count), so a fast server that is already busy does not receive every new request,
  as in common "least time" balancers; at cold start, unmeasured servers are tried in turn.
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
        server = min(self.stats, key=lambda s: (self.estimate(s) * (self.stats[s]["in_flight"] + 1), self.stats[s]["in_flight"]))
        self.stats[server]["in_flight"] += 1
        return server

    def record_response(self, server, response_time: float) -> None:
        st = self.stats[server]
        st["in_flight"] = max(0, st["in_flight"] - 1)
        current = st["ewma"]  # the undecayed average: decay is only for choosing, never stored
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

    # The stored average is a real average of samples: a server that always answers in 1.0 s
    # keeps an EWMA of exactly 1.0, however long it sat idle between measurements.
    lb4 = LeastResponseTime(["A"], clock=lambda: t[0])
    for _ in range(5):
        t[0] += 30
        s4 = lb4.get_next_server(); lb4.record_response(s4, 1.0)
    assert abs(lb4.stats["A"]["ewma"] - 1.0) < 1e-9

    # One outlier does not swing the choice: B averages 0.1 s, then has one 1.0 s response
    # (EWMA 0.3 * 1.0 + 0.7 * 0.1 = 0.37), and is still preferred over C at 0.5 s.
    lb5 = LeastResponseTime(["B", "C"], clock=lambda: t[0])
    for _ in range(5):
        lb5.record_response("B", 0.1)
    lb5.record_response("C", 0.5)
    lb5.record_response("B", 1.0)
    assert abs(lb5.stats["B"]["ewma"] - 0.37) < 1e-9
    assert lb5.get_next_server() == "B"

    # In-flight requests count: B (0.1 s) takes requests until its score passes C's (0.3 s).
    lb2 = LeastResponseTime(["B", "C"], clock=lambda: t[0])
    lb2.record_response("B", 0.1); lb2.record_response("C", 0.3)
    assert [lb2.get_next_server() for _ in range(3)] == ["B", "B", "C"]

    # Cold start: unmeasured servers are tried in turn instead of piling onto the first one.
    lb3 = LeastResponseTime(["A", "B", "C"], clock=lambda: t[0])
    assert [lb3.get_next_server() for _ in range(3)] == ["A", "B", "C"]
    print("least response time: all checks passed")
