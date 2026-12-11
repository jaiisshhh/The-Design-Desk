# Resilience Patterns: Timeouts, Retries, Circuit Breakers and Bulkheads

The primer covers [fail-over](#fail-over), health checks in [load balancers](#load-balancer), and [back pressure](#back-pressure) with retries "perhaps with exponential backoff". This lesson covers the patterns that stop one slow or failing dependency from taking a whole system down: timeouts, retries with jitter, circuit breakers, bulkheads, load shedding and graceful degradation.

## How cascading failures happen

1. A database slows down.
2. Requests to it wait. Each waiting request holds a thread, a connection and memory in the calling service.
3. The calling service runs out of threads or connections and starts timing out for *all* requests, including ones that never touch the database.
4. Its own callers do the same. Clients retry, multiplying the load on the already-struggling database.

Every pattern below breaks one link in this chain.

## Timeouts

* **Every remote call needs a timeout.** Library defaults are often infinite or very long.
* Set it from the dependency's measured latency (for example slightly above its 99.9th percentile), not by guesswork.
* Distinguish **connect** timeouts (short) from **request** timeouts.
* Propagate a **deadline**: if the user-facing request has 300 ms left, downstream calls should not wait 2 s. gRPC carries deadlines across calls for this reason.

## Retries with exponential backoff and jitter

Retry only when it can help:

* the error is **transient** (timeout, connection reset, 503, 429), and
* the operation is **idempotent** or carries an idempotency key ([distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).

Wait longer after each failure (**exponential backoff**) and randomize the wait (**jitter**) so thousands of clients do not retry in lockstep. If a 429 or 503 response carries a `Retry-After` header, wait at least that long. AWS's analysis found "full jitter" — a random wait between zero and the exponential cap — works well:

```python
import random
import time


def call_with_retries(fn, attempts=5, base=0.1, cap=5.0,
                      retryable=(TimeoutError, ConnectionError)):
    for attempt in range(attempts):
        try:
            return fn()
        except retryable:
            if attempt == attempts - 1:
                raise
            # Full jitter: sleep a random time up to the exponential backoff cap.
            time.sleep(random.uniform(0, min(cap, base * 2 ** attempt)))
```

**Retry amplification:** if three layers each make up to three attempts, one failing request at the top can become up to 27 calls at the bottom. Retry at one layer (usually the one closest to the failure), cap total attempts, and consider a **retry budget** (e.g. retries may add at most 10% extra load).

## Circuit breakers

A circuit breaker wraps calls to a dependency and **fails fast** when that dependency is clearly unhealthy, giving it time to recover instead of piling on more requests.

```text
CLOSED ──(too many failures)──► OPEN ──(after reset timeout)──► HALF-OPEN
   ▲                                                               │
   └──────────(trial request succeeds)───────────────────────────┘
                     (trial request fails) ──► back to OPEN
```

```python
import time


class CircuitBreaker:
    def __init__(self, failure_threshold=5, reset_timeout=30.0):
        self.failure_threshold = failure_threshold
        self.reset_timeout = reset_timeout
        self.failures = 0
        self.state = "closed"
        self.opened_at = 0.0

    def call(self, fn, *args, **kwargs):
        if self.state == "open":
            if time.monotonic() - self.opened_at < self.reset_timeout:
                raise RuntimeError("circuit open: failing fast")
            self.state = "half-open"            # allow a trial request through
        try:
            result = fn(*args, **kwargs)
        except Exception:
            self.failures += 1
            if self.state == "half-open" or self.failures >= self.failure_threshold:
                self.state = "open"
                self.opened_at = time.monotonic()
            raise
        self.failures = 0
        self.state = "closed"
        return result
```

This sketch is single-threaded; production libraries track failure *rates* over sliding windows and limit how many trial requests run in the half-open state.

## Bulkheads

Ships are divided into watertight compartments so one leak does not sink the ship. In software: **isolate resources per dependency** — separate thread pools, connection pools or even separate service instances — so a slow recommendations service can exhaust only *its* pool, not the threads that serve checkout.

## Load shedding and graceful degradation

* **Load shedding**: when overloaded, reject some requests quickly (HTTP 503) rather than serving all of them slowly. Shed low-priority traffic first (background sync before checkout). This complements [back pressure](#back-pressure) and [rate limiting](supp:rate-limiting).
* **Graceful degradation / fallbacks**: serve a cached or default result when a dependency fails — show popular items instead of personalized recommendations, hide the "reviews" widget, accept the order and send the confirmation email later.
* **Queue limits**: bounded queues with timeouts, so work that can no longer meet its deadline is dropped instead of processed uselessly.

## Health checks: liveness vs readiness

* **Liveness**: "is this process stuck?" — if it fails, restart it.
* **Readiness**: "should this instance receive traffic right now?" — fail it while warming up or overloaded; the load balancer stops routing to it.

Mixing them up causes restart loops: a liveness check that calls the database restarts every healthy instance when the database has an outage. Be careful with dependencies in readiness checks too — if a dependency that *all* instances share goes down, every instance turns unready at once and the whole service drops out instead of serving fallbacks. (See [containers and orchestration](supp:containers-and-orchestration).)

## Testing resilience

Netflix's **Chaos Monkey** randomly terminates production instances to make sure systems tolerate it. More broadly, *chaos engineering* runs controlled experiments — inject latency, kill a zone — and verifies that timeouts, fallbacks and fail-over actually work.

| Pattern | Protects against |
|---|---|
| Timeouts / deadlines | Waiting forever on a slow dependency |
| Retries + backoff + jitter | Transient errors (without causing retry storms) |
| Circuit breaker | Hammering a dependency that is down |
| Bulkhead | One dependency exhausting shared resources |
| Load shedding | Overload turning into total failure |
| Fallbacks | Losing a non-critical feature taking the page down |

## Source(s) and further reading

* [Timeouts, retries, and backoff with jitter (Amazon Builders' Library)](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)
* [Exponential Backoff and Jitter (AWS Architecture Blog)](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
* [CircuitBreaker (Martin Fowler)](https://martinfowler.com/bliki/CircuitBreaker.html)
* [Implementing health checks (Amazon Builders' Library)](https://aws.amazon.com/builders-library/implementing-health-checks/)
* [Handling Overload](https://sre.google/sre-book/handling-overload/) and [Addressing Cascading Failures](https://sre.google/sre-book/addressing-cascading-failures/) (Google SRE book)
* [Applying back pressure when overloaded](http://mechanical-sympathy.blogspot.com/2012/05/apply-back-pressure-when-overloaded.html) — linked from the primer
