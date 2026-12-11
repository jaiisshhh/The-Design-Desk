# Design a Rate Limiter (Object-Oriented)

## Constraints and assumptions

* Is this the distributed system design question or the class design question?
    * The class design: a library used inside one process. The distributed version (shared counters in Redis, many gateway nodes) is covered in [Rate Limiting](supp:rate-limiting)
* What is limited?
    * Requests per client key (user id, API key or IP) within a time window
* Which algorithms?
    * Token bucket, fixed window counter, sliding window log and sliding window counter, selectable per limiter
* Can a request cost more than one unit?
    * Yes, `cost` lets an expensive call consume several units
* What does the caller get back?
    * Whether the request is allowed, how much capacity remains, and how long to wait before retrying (to fill a `Retry-After` header)
* Is it used from many threads?
    * Yes; concurrent requests for the same key must never exceed the limit
* How is time measured?
    * With a monotonic clock, injected so tests can control it
* What is out of scope?
    * Evicting idle keys, persistence and cross-process sharing (see Extensions)

## Approach

The requirement "selectable algorithm" points straight at the **Strategy** pattern. Each algorithm holds the state for *one* client and answers one question: may this request proceed at time `now`? A separate `RateLimiter` maps keys to algorithm instances and handles thread safety, so no algorithm has to think about locks or keys.

| Class | Responsibility |
|---|---|
| `Clock` (abstract) → `MonotonicClock`, `FakeClock` | Source of time; the fake one is advanced by tests |
| `Decision` | Result: `allowed`, `remaining`, `retry_after` |
| `RateLimitAlgorithm` (abstract) | `try_acquire(now, cost) -> Decision` for one client |
| `TokenBucket`, `FixedWindowCounter`, `SlidingWindowLog`, `SlidingWindowCounter` | The four algorithms |
| `RateLimiter` | Per-key registry of algorithm instances, created lazily by a factory; one lock per key |

**Patterns and principles used**

* **Strategy** — the algorithm is chosen by the factory passed to `RateLimiter`. The limiter code is identical for all four.
* **Factory** — `RateLimiter(lambda now: TokenBucket(capacity=5, refill_rate=2.0, now=now))`. The limiter does not know algorithm parameters; it only knows how to ask for a new instance when it sees a new key.
* **Dependency injection** — the `Clock` is passed in. Tests that would otherwise need `time.sleep` run instantly and deterministically.
* **Single responsibility** — algorithms do arithmetic; `RateLimiter` does keys and concurrency.

## Solution walkthrough

The code is in `rate-limiter-lld.py`. All four algorithms are explained conceptually in [Rate Limiting](supp:rate-limiting#algorithms); here the focus is on how they are implemented as interchangeable classes.

### Token bucket

State: `tokens` (a float) and `last` (the time of the last refill). On each call the bucket **refills lazily**: it adds `(now − last) × refill_rate` tokens, capped at `capacity`. There is no background timer thread, which is why this algorithm is cheap. If at least `cost` tokens are present they are taken; otherwise `retry_after = (cost − tokens) / refill_rate`, the exact time until enough tokens accumulate. A cost larger than the capacity can never succeed, so it raises `ValueError` instead of returning a misleading `retry_after`; the three window algorithms do the same for a cost above their limit.

The test drains a 5-token bucket, sees the sixth request denied with `retry_after == 0.5` (refill rate 2 per second), waits 0.5 s for one more, then waits 100 s and confirms the bucket holds at most 5.

### Fixed window counter

The window start is `floor(now / window) × window`, so windows are aligned (10:00:00–10:00:10, …). A new window resets the count. It is the simplest algorithm, and the test demonstrates its known flaw: three requests at second 109 and three at second 110 are all accepted — six requests within one second under a limit of 3 per 10 s.

### Sliding window log

A `deque` holds the timestamp of every accepted unit. Each call first pops timestamps older than `now − window` from the left (they are in time order, so popping from the front is enough), then accepts if `len(log) + cost ≤ limit`. This is exact — the boundary burst above is rejected — but memory is proportional to the limit per key. For `retry_after`, the code finds the timestamp that must expire to make room for `cost` units and reports when it will.

### Sliding window counter

Two counters, current and previous window. The estimated count in the sliding window is `previous × overlap + current`, where `overlap` is the fraction of the previous window still inside the sliding window. Fifteen seconds into a 60-second window, 75% of the previous window still counts: with 10 requests last window and a limit of 10, only 2 more are accepted (7.5 + 1 and 8.5 + 1 fit; 9.5 + 1 does not). It assumes requests in the previous window were spread evenly, which is why it is an approximation, but it needs only two integers per key.

`_roll` identifies windows by integer index (`floor(now / window)`), not by float start time: a check such as `start − previous_start == window` silently fails for a window of 0.1 s because of floating-point rounding, and the limiter would then forget the previous window (a test covers this). If more than one full window has passed, both counters are stale and reset to zero.

`retry_after` is calculated rather than guessed. If the request fits once the previous window's weight has decayed, the code solves `previous × overlap + current + cost ≤ limit` for the time. Otherwise it must wait for the next window, where the current count becomes the decaying previous count. In the test, after 10 of 10 requests in the first window the answer is 66 s, not the 60 s that "wait for the next window" would suggest; at second 75 with two more requests accepted it is 3 s.


### The keyed limiter and thread safety

`allow(key, cost)` gets (or creates) the key's `(lock, algorithm)` pair and calls `try_acquire` while holding that key's lock.

Why a lock? Every algorithm does **read–check–write**: read tokens, compare with cost, subtract. Without a lock, two threads can both read "1 token left", both decide to allow, and both subtract — a classic race condition that lets traffic exceed the limit. The test starts 16 threads making 800 calls against a 100-token bucket and asserts that exactly 100 succeed.

Locks are **per key**, so traffic for `alice` never waits for `bob`. Creating a key's entry uses double-checked locking: a lock-free dictionary read first, and only if the key is missing, take the registry lock and check again before creating it. Without the second check, two threads seeing a new key at the same time could create two buckets and one thread's consumption would be lost.

## Extensions

* **Distributed limits:** several processes must share counters. Move state to Redis and make each check atomic on the server (a Lua script or `INCR` + `EXPIRE` for fixed windows). The `RateLimitAlgorithm` interface stays; a `RedisTokenBucket` implements it. See [Rate Limiting](supp:rate-limiting#distributed-rate-limiting).
* **Idle-key eviction:** `_buckets` grows with every client ever seen. Evict keys untouched for longer than a full refill or window, for example with an LRU map like the [primer's LRU cache](primer:solutions/object_oriented_design/lru_cache/lru_cache.ipynb).
* **Rules and tiers:** a `RuleSet` maps (route, plan) to a factory, so free users get 10 requests per minute and paid users 1,000.
* **Composite limits:** allow a request only if *all* of several limiters agree (per second and per day). Note the subtlety: if the second limiter rejects, the first has already consumed a unit; either accept that or add a `refund` method.
* **Leaky bucket:** a queue drained at a fixed rate smooths output instead of rejecting bursts; it would be a fifth strategy, returning a delay instead of a rejection.
* **HTTP integration:** a middleware calls `allow(client_key)` and returns status 429 with `Retry-After: ceil(decision.retry_after)`.

## Source(s) and further reading

* [Token bucket — Wikipedia](https://en.wikipedia.org/wiki/Token_bucket)
* [RFC 6585, section 4: 429 Too Many Requests](https://www.rfc-editor.org/rfc/rfc6585#section-4)
* [time.monotonic — Python documentation](https://docs.python.org/3/library/time.html#time.monotonic)
* [Lock objects — Python threading documentation](https://docs.python.org/3/library/threading.html#lock-objects)
* [Scaling your API with rate limiters — Stripe engineering blog](https://stripe.com/blog/rate-limiters)
* [Concurrency Basics: Threads, Locks and Race Conditions](supp:ood-fundamentals/4-concurrency-basics)
