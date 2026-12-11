# Rate Limiting

A rate limiter caps how many requests a client may make in a period of time. The primer lists "Design an API rate limiter" among its [additional questions](#additional-system-design-interview-questions) with a link to Stripe's write-up, and it is a compact design problem in its own right. It is closely related to [back pressure](#back-pressure): back pressure protects a service from total load, rate limiting enforces fair use per client.

## Why limit rates?

* **Protect availability** from abusive clients, buggy retry loops and traffic spikes.
* **Fairness** between tenants on shared infrastructure.
* **Cost control** for expensive operations (sending SMS, calling paid third-party APIs).
* **Security**: slow down credential stuffing and scraping (login and password-reset endpoints).

## Where to enforce it

* **At the edge**: API gateway, [load balancer](#load-balancer) or [reverse proxy](#reverse-proxy-web-server). Rejects bad traffic before it reaches application servers.
* **In the service**: when the limit depends on business data (plan tier, per-account quotas).
* **On the client**: polite clients throttle themselves, but never rely on it.

Typical keys: user id, API key, client IP, endpoint, tenant — or a combination such as `user_id + endpoint`.

## How to reject

Return **HTTP 429 Too Many Requests** (defined in RFC 6585) with a `Retry-After` header telling the client when to try again. Many APIs also return headers such as `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` so clients can pace themselves. Well-behaved clients retry with [exponential backoff and jitter](supp:resilience-patterns).

Compare with back pressure, where an overloaded service replies **503** regardless of who is asking.

## Algorithms

### Fixed window counter

Keep one counter per client per window (for example per minute). Reject once the counter exceeds the limit; reset when the window changes.

* Very cheap: one counter per key.
* **Boundary burst:** a client can send the full limit at 12:00:59 and again at 12:01:00 — up to twice the limit within about one second, because the two bursts fall into different windows.

### Sliding window log

Store the timestamp of every accepted request; drop timestamps older than the window; reject if the remaining count reaches the limit.

* Exact.
* Memory grows with the number of requests per window.

### Sliding window counter

Approximate the sliding window from two fixed-window counters:

```text
estimate = count(current window) + count(previous window) × (1 − elapsed fraction of current window)
```

* Example: limit 100 per minute; the previous minute had 80 requests, the current one has 30 so far and is 25% elapsed. Estimate = 30 + 80 × 0.75 = 90, so the request is allowed. Had only 10% of the minute elapsed, the estimate would be 30 + 80 × 0.9 = 102 and the request would be rejected.
* Cheap like the fixed window, but smooths the boundary burst. It assumes the previous window's requests were spread evenly, so it is an approximation; Cloudflare described using it at very large scale and measuring very few wrong decisions.

### Token bucket

A bucket holds up to `capacity` tokens and is refilled at `rate` tokens per second. Each request removes a token; if the bucket is empty, the request is rejected.

* Allows **bursts** up to `capacity` while enforcing a long-run average of `rate`: over any interval of `t` seconds at most `capacity + rate × t` requests get through.
* Only two numbers per key (tokens, last refill time). Stripe and Amazon API Gateway both describe their throttling in terms of token buckets (API Gateway's "rate" and "burst" settings are the refill rate and the bucket capacity).

```python
import time


class TokenBucket:
    def __init__(self, rate_per_sec, capacity):
        self.rate = rate_per_sec
        self.capacity = capacity
        self.tokens = capacity
        self.updated = time.monotonic()

    def allow(self, cost=1):
        now = time.monotonic()
        # Refill lazily based on the time elapsed since the last request.
        self.tokens = min(self.capacity, self.tokens + (now - self.updated) * self.rate)
        self.updated = now
        if self.tokens >= cost:
            self.tokens -= cost
            return True
        return False
```

### Leaky bucket

Requests enter a bounded queue that drains at a constant rate. Bursts are **smoothed** into a steady output instead of being rejected outright (until the queue is full). Useful in front of a downstream system that needs a constant pace; adds queueing delay. (The name is also used for a "meter" variant that rejects instead of queueing; that variant behaves like a token bucket.)

The algorithms differ mainly in how much traffic they let through in a short burst:

| Algorithm | Worst-case short burst | Memory per key | Accuracy | Notes |
|---|---|---|---|---|
| Fixed window | Up to 2× the limit around a window boundary | 1 counter | Approximate | Simplest |
| Sliding window log | The limit, never more in any window | One entry per request | Exact | Expensive at high limits |
| Sliding window counter | About the limit (small estimation error) | 2 counters | Close approximation | Good default at scale |
| Token bucket | `capacity`, then `rate` per second | 2 numbers | Exact | Very common in APIs |
| Leaky bucket (queue) | None downstream: bursts wait in the queue | Queue | Exact output rate | Adds latency |

Try them side by side in the [rate limiter simulator](/toolkit/rate-limiter).

## Distributed rate limiting

With many API servers behind a load balancer, each server sees only part of a client's traffic. Options:

* **Central store** (usually Redis or another [key-value store](#key-value-store)): every server updates the same counter. Use atomic operations: with a limit of 100 and separate read-then-write steps, two servers can both read "99", both decide one more request fits, and together let 101 through.

```text
count = INCR  ratelimit:{client_id}:{window}
if count == 1: EXPIRE ratelimit:{client_id}:{window} {window_seconds}
if count > limit: reject with 429
```

  `INCR` is atomic, so this fixed-window counter is safe. (If the server crashes between `INCR` and `EXPIRE`, that one key never expires; it only wastes memory because the next window uses a new key, but you can send both commands in one `MULTI` transaction or Lua script to avoid it.) For a token bucket the whole read-modify-write must happen atomically, e.g. in a Lua script executed inside Redis.
* **Sticky routing**: route each client to the same limiter instance using [consistent hashing](supp:consistent-hashing), so counters can stay in local memory.
* **Local limits with periodic sync**: each server enforces `limit / number_of_servers` or syncs counts every few hundred milliseconds. Cheaper, but approximate.

Decide what happens when the counter store is down: **fail open** (allow traffic, risk overload) or **fail closed** (reject traffic, risk an outage caused by the limiter itself). A common choice is to fail open for ordinary endpoints (Stripe's write-up recommends that a limiter bug or a Redis outage should not take the API down) and to fail closed for sensitive ones such as login.

### Disadvantage(s): rate limiting

* Clients behind a shared IP (corporate NAT, mobile carriers) can be limited together unfairly; prefer authenticated keys.
* A central counter adds a network round trip to every request and becomes a dependency that must be highly available.
* Limits need tuning and monitoring; limits that are too strict look like outages to customers.

## Designing one in an interview

1. Requirements: limit by what key, which limits (per second, per day), hard or soft limits, distributed or single node, latency budget.
2. Placement: gateway or middleware.
3. Algorithm: token bucket or sliding window counter, with the reasoning above.
4. Storage: Redis with atomic operations and TTLs; sharded by client key.
5. Responses: 429 + `Retry-After`; rate limit headers.
6. Operations: rules stored in configuration, metrics on rejected requests, fail-open/closed decision.

## Source(s) and further reading

* [Scaling your API with rate limiters (Stripe)](https://stripe.com/blog/rate-limiters) — linked from the primer
* [RFC 6585: Additional HTTP Status Codes (429 Too Many Requests)](https://www.rfc-editor.org/rfc/rfc6585)
* [How we built rate limiting capable of scaling to millions of domains (Cloudflare)](https://blog.cloudflare.com/counting-things-a-lot-of-different-things/)
* [Throttle requests to your REST APIs (Amazon API Gateway)](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html) — token-bucket rate and burst settings
* [Token bucket](https://en.wikipedia.org/wiki/Token_bucket) and [Leaky bucket](https://en.wikipedia.org/wiki/Leaky_bucket)
