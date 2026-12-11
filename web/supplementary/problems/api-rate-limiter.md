# Design an API Rate Limiter

*A public API serves a million developer accounts on free and paid plans. Each plan has limits, such as "100 requests per second with bursts of 200" and "10,000 requests per day", and some endpoints have their own stricter limits. Design the service that enforces these limits across dozens of gateway servers in several regions, adds at most a millisecond or two to each request, can be reconfigured without a deploy, and behaves sensibly when its own storage fails. The [rate limiting lesson](supp:rate-limiting) compares the algorithms (token bucket, sliding window and friends); this problem is the end-to-end system around them: rules, placement, the Redis data model and atomic updates, multi-region behaviour and failure modes. The primer lists this question among its [additional questions](#additional-system-design-interview-questions).*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Service** limits requests per client key (API key, user, or IP for anonymous calls) according to rules that depend on plan and endpoint
* **Service** enforces several limits at once, such as a per-second rate with bursts and a daily quota
* **Client** that exceeds a limit receives **429 Too Many Requests** with `Retry-After` and rate-limit headers; clients within limits see their remaining budget
* **Operator** changes rules (new plan, emergency limit for one customer) without redeploying, and can test a rule in **shadow mode** first
* **Service** works across many gateway instances and multiple regions
* **Service** adds little latency and keeps the API available when the limiter's storage is slow or down
* **Operator** sees metrics on allowed and rejected traffic per rule and client

#### Out of scope

* Volumetric DDoS protection at the network edge (handled by the CDN/WAF in front of us)
* Billing for usage beyond quotas
* Concurrency limits (maximum in-flight requests per client), mentioned as a follow-up

### Constraints and assumptions

#### State assumptions

* **1 million** client keys, about half of them active on a given day
* API traffic: **300,000 requests per second** on average, **1 million per second** at peak
* Each request is checked against **2–3 rules** on average
* Added latency budget for the limiter: ~1 ms median, < 5 ms at p99
* Limits are meant to be accurate to within a few percent; brief over-admission during failures is acceptable, false rejections are worse
* Redis round trip inside one availability zone ≈ 0.5 ms; one Redis shard executes roughly 50,000 short Lua scripts per second (an assumption to verify with a benchmark)
* One gateway instance handles about 20,000 requests per second

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Requests per day: 300,000 × 86,400 = **25.9 billion**
* Limiter checks: one Redis script call per request (all of a request's rules are evaluated in one call, see Step 3) → **1 million calls per second** at peak
* Redis shards: 1,000,000 / 50,000 = 20 primaries; with ~50% headroom → **30 primaries**, each with a replica
* Memory: 500,000 active clients × 3 keys × ~150 bytes ≈ **225 MB**; even 1 million clients ≈ 450 MB. Memory is trivial; **operations per second** size the cluster
* Gateways: 1,000,000 / 20,000 = **50 instances** at peak
* Rejections: if 2% of peak requests are throttled, **20,000 rejections per second**; log a sample, count all of them in metrics

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "API rate limiter: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "API Clients", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "gw", "type": "web", "label": "API Gateway + Limiter", "x": 3, "y": 3 },
    { "id": "redis", "type": "cache", "label": "Redis Counters", "x": 5, "y": 1 },
    { "id": "backend", "type": "service", "label": "Backend Services", "x": 5, "y": 3 },
    { "id": "events", "type": "stream", "label": "Throttle Events", "x": 7, "y": 4 },
    { "id": "mon", "type": "monitor", "label": "Metrics & Alerts", "x": 7, "y": 1 },
    { "id": "ops", "type": "client", "label": "Operators", "x": 0, "y": 6 },
    { "id": "rules", "type": "service", "label": "Rules Service", "x": 3, "y": 6 },
    { "id": "rulesdb", "type": "sql", "label": "Rules DB", "x": 5, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "gw" },
    { "from": "gw", "to": "redis", "label": "EVALSHA" },
    { "from": "gw", "to": "backend", "label": "allowed" },
    { "from": "gw", "to": "events", "label": "429 samples" },
    { "from": "gw", "to": "mon", "label": "counters" },
    { "from": "ops", "to": "rules" },
    { "from": "rules", "to": "rulesdb" },
    { "from": "rules", "to": "gw", "label": "rule set" }
  ]
}
```

* The limiter runs **inside the API gateway** as middleware, after authentication (so it knows the API key and plan) and before routing to backends.
* Rules are authored through the **Rules Service**, stored in the **Rules DB**, and pushed to every gateway, which keeps a compiled copy in memory: no lookup per request.
* For each request, the gateway evaluates all matching rules with **one atomic Lua script** in the **Redis** shard that holds that client's counters.
* Allowed requests continue to the **backends**; rejected ones get a 429 immediately. Counters go to **metrics**; samples of rejections go to an event stream for customer-facing usage dashboards and analysis.

**Placement trade-offs** ([where to enforce it](supp:rate-limiting#where-to-enforce-it)):

| Placement | Pros | Cons |
|---|---|---|
| CDN / WAF edge | Stops floods before they reach us | Knows little about plans and API keys; coarse, IP-based |
| **API gateway middleware** (our choice) | One place for every service; knows the key and plan; rejects before backend work | Gateway must reach Redis with low latency |
| Central rate-limit service called by gateways | Language-agnostic, centrally owned | An extra network hop and another service to scale |
| Inside each service | Can use business data (cost of an operation, account state) | Duplicated logic; load has already reached the service |

We use gateway middleware for plan and endpoint limits, and let individual services add business-specific limits (for example "5 password-reset emails per account per hour").

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Operator defines and changes rate-limit rules

Rules are data, not code:

```yaml
rules:
  - id: free-per-second
    match: { plan: free }
    key: [api_key]
    algorithm: token_bucket
    rate: 10            # tokens added per second
    burst: 20           # bucket capacity
  - id: pro-per-second
    match: { plan: pro }
    key: [api_key]
    algorithm: token_bucket
    rate: 100
    burst: 200
  - id: free-daily-quota
    match: { plan: free }
    key: [api_key]
    algorithm: fixed_window
    window: 1d
    limit: 10000
  - id: search-endpoint
    match: { route: "POST /v1/search" }
    key: [api_key, route]
    algorithm: token_bucket
    rate: 5
    burst: 10
  - id: login-per-ip
    match: { route: "POST /v1/login" }
    key: [client_ip]
    algorithm: sliding_window_counter
    window: 1m
    limit: 10
    on_store_failure: deny     # fail closed for a sensitive endpoint
    mode: shadow               # log would-be rejections, do not enforce yet (on_store_failure applies once enforced)
```

```sql
CREATE TABLE rule_sets (
  version     BIGINT PRIMARY KEY,          -- monotonically increasing
  body        JSONB       NOT NULL,        -- validated, compiled rule set
  created_by  VARCHAR(64) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL,
  status      VARCHAR(10) NOT NULL         -- DRAFT, ACTIVE, ROLLED_BACK
);

CREATE TABLE client_overrides (            -- per-customer exceptions, e.g. a raised limit
  api_key_id  BIGINT      NOT NULL,
  rule_id     VARCHAR(64) NOT NULL,
  rate        NUMERIC,
  burst       INT,
  limit_value BIGINT,
  expires_at  TIMESTAMPTZ,
  PRIMARY KEY (api_key_id, rule_id)
);
```

* The Rules Service **validates** a new rule set (schema, no absurd values, no rule that would block all traffic), stores it as a new version, and publishes it. Gateways poll every few seconds or hold a watch on a configuration store, and swap the compiled rules atomically.
* **Matching**: rules are indexed by route and plan; every matching rule applies, and a request must pass all of them. Per-client overrides replace a rule's numbers for that key.
* **Shadow mode** evaluates and counts a rule without enforcing it, so operators can see how many requests *would* be rejected before switching it on. **Rollback** re-activates the previous version.

### Use case: Gateway checks a request against its limits

**Redis key layout.** Keys contain a **hash tag** in braces so that every counter for one client lives in the same Redis Cluster slot; a single script can then touch them all atomically.

```text
rl:{k:7f3a}:tb:pro-per-second           hash   { tokens: "143.5", ts: "1796983200123" }   TTL ≈ time to refill
rl:{k:7f3a}:fw:free-daily-quota:20261211 string counter                                     TTL 2 days
rl:{ip:203.0.113.9}:sw:login-per-ip:29949720   two per-minute counters for the sliding window
```

**Why atomic?** With 50 gateways, two of them may read "tokens = 1" for the same client at the same moment and both allow the request. The read-modify-write must run as one indivisible operation on the Redis server. Redis executes a Lua script atomically (no other command runs in between), so the script below checks a token bucket **and** a daily quota and consumes from both only if both allow it, so a rejected request never burns daily quota:

```lua
-- KEYS[1] = token-bucket hash, KEYS[2] = daily counter (same hash tag → same slot)
-- ARGV[1] = rate (tokens/s), ARGV[2] = burst, ARGV[3] = cost, ARGV[4] = daily limit, ARGV[5] = daily TTL (s)
local rate, burst = tonumber(ARGV[1]), tonumber(ARGV[2])
local cost, daily_limit, daily_ttl = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])

local t = redis.call('TIME')                        -- Redis server clock: no gateway clock skew
local now_ms = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local b = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(b[1]) or burst              -- a new client starts with a full bucket
local ts = tonumber(b[2]) or now_ms
tokens = math.min(burst, tokens + math.max(0, now_ms - ts) * rate / 1000)   -- lazy refill

local used = tonumber(redis.call('GET', KEYS[2]) or '0')
local verdict, retry_ms = 0, 0                      -- 0 = allowed, 1 = rate limited, 2 = quota exhausted

if tokens < cost then
  verdict, retry_ms = 1, math.ceil((cost - tokens) * 1000 / rate)
elseif used + cost > daily_limit then
  verdict = 2                                       -- gateway computes the reset time (next UTC midnight)
else
  tokens = tokens - cost
  used = redis.call('INCRBY', KEYS[2], cost)
  if used == cost then redis.call('EXPIRE', KEYS[2], daily_ttl) end
end

redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'ts', now_ms)
redis.call('PEXPIRE', KEYS[1], math.ceil(burst * 1000 / rate) + 1000)   -- idle bucket is full again: drop it
return { verdict, math.floor(tokens), daily_limit - used, retry_ms }
```

* The gateway loads the script once (`SCRIPT LOAD`) and calls it by hash with `EVALSHA`, sending only the keys and numbers; if a shard answers `NOSCRIPT` (for example after a restart or failover), it falls back to `EVAL` with the full script. Calling `TIME` before writing is safe because, since Redis 5, scripts are replicated by their effects (the write commands they ran) rather than re-executed on replicas; older versions required `redis.replicate_commands()` at the top of such a script.
* Everything in the script is O(1), which matters: a long script would block the whole Redis shard.
* An idle bucket expires once it would have refilled anyway, so inactive clients cost no memory.
* The script shows the common pair (per-second bucket + daily quota). A general version loops over a list of `(key, algorithm, parameters)` triples, checks them all first, and consumes from all only if every rule allows the request.

**Simpler counters without Lua.** A fixed-window quota can be two pipelined commands:

```text
INCR   rl:{k:7f3a}:fw:free-daily-quota:20261211
EXPIRE rl:{k:7f3a}:fw:free-daily-quota:20261211 172800 NX     -- Redis 7+: set the TTL only if none
```

`INCR` is atomic, and because every request re-sends `EXPIRE … NX`, a crash between the two commands cannot leave a key without a TTL for long. The sliding-window counter works the same way with the current and previous window's counters ([sliding window counter](supp:rate-limiting#sliding-window-counter)).

**Responding.** Successful responses carry the remaining budget; rejections carry when to retry ([how to reject](supp:rate-limiting#how-to-reject)):

```
HTTP/1.1 429 Too Many Requests
Retry-After: 1
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1796983201
Content-Type: application/json

{ "error": "rate_limited", "rule": "pro-per-second", "retry_after_ms": 600 }
```

`Retry-After` is in whole seconds (rounded up). A draft IETF standard defines `RateLimit` / `RateLimit-Policy` header fields; many APIs still use the `X-RateLimit-*` convention, so pick one and document it.

**A small optimisation for abusive clients.** When a key is rejected with "retry in 600 ms", the gateway remembers that locally for 600 ms and rejects further requests from that key without calling Redis. A client hammering at 50,000 requests per second then costs Redis almost nothing.

### Use case: Service keeps working when the limiter's storage fails

The limiter must never be the reason the API is down ([resilience patterns](supp:resilience-patterns)).

| Failure | Behaviour |
|---|---|
| Redis call slower than the timeout (e.g. 5 ms) | Treat as unavailable for this request; apply the fallback below |
| Redis shard down or failing over | A circuit breaker per shard stops calling it for a few seconds; requests for keys on that shard use the fallback |
| Fallback, normal rules (`on_store_failure: allow`) | **Fail open** to a **local token bucket** per gateway with `limit / number_of_gateways`: approximate, but still protective |
| Fallback, sensitive rules (`on_store_failure: deny`) | **Fail closed** (login, SMS sending): better to refuse than to allow credential stuffing |
| Replica promoted after failover | Asynchronous replication may lose the last few hundred milliseconds of counts, so clients get a small temporary bonus; acceptable |
| Bad rule pushed | Validation, shadow mode, staged rollout to a few gateways first, and one-click rollback |
| Gateway restarts | Only local caches are lost; state lives in Redis |

Alert on the fallback rate: if many gateways are running on local buckets, limits are only approximate ([observability](supp:observability)).

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "API rate limiter: scaled, multi-region design",
  "nodes": [
    { "id": "client", "type": "client", "label": "API Clients", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "GeoDNS", "x": 1, "y": 1 },
    { "id": "edge", "type": "cdn", "label": "Edge / WAF", "x": 1, "y": 3 },
    { "id": "gwa", "type": "web", "label": "Gateways Region A", "x": 3, "y": 2 },
    { "id": "gwb", "type": "web", "label": "Gateways Region B", "x": 3, "y": 5 },
    { "id": "ra", "type": "cache", "label": "Redis Cluster A", "x": 5, "y": 1 },
    { "id": "ba", "type": "service", "label": "Backends A", "x": 5, "y": 3 },
    { "id": "bb", "type": "service", "label": "Backends B", "x": 5, "y": 4 },
    { "id": "rb", "type": "cache", "label": "Redis Cluster B", "x": 5, "y": 6 },
    { "id": "sync", "type": "worker", "label": "Quota Sync", "x": 7, "y": 3 },
    { "id": "rules", "type": "service", "label": "Rules Service", "x": 6, "y": 7 },
    { "id": "rulesdb", "type": "sql", "label": "Rules DB", "x": 8, "y": 7 },
    { "id": "mon", "type": "monitor", "label": "Metrics / Shadow Mode", "x": 8, "y": 1 },
    { "id": "usage", "type": "analytics", "label": "Usage Analytics", "x": 9, "y": 4 }
  ],
  "edges": [
    { "from": "client", "to": "dns" },
    { "from": "client", "to": "edge" },
    { "from": "edge", "to": "gwa" },
    { "from": "edge", "to": "gwb" },
    { "from": "gwa", "to": "ra", "label": "local check" },
    { "from": "gwa", "to": "ba" },
    { "from": "gwb", "to": "bb" },
    { "from": "gwb", "to": "rb", "label": "local check" },
    { "from": "ra", "to": "sync", "label": "daily counts" },
    { "from": "rb", "to": "sync", "label": "daily counts" },
    { "from": "rules", "to": "gwb", "label": "rule set" },
    { "from": "rules", "to": "rulesdb" },
    { "from": "gwa", "to": "mon" },
    { "from": "sync", "to": "usage" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Redis throughput.** At 1 million checks per second, use a Redis Cluster of ~30 primaries; keys are spread by their hash tag (the client key), so load scales with the number of clients, as in [sharding](#sharding). Replicas provide failover, not read capacity: every check is a write. Gateways keep pooled, pipelined connections to every shard and call `EVALSHA` once per request.

**Hot keys.** One very large customer sending 50,000 requests per second puts all of them on one shard. Two remedies:

* **Token leasing**: a gateway takes tokens in batches (for example 100 at a time) from the central bucket and spends them locally; Redis sees 1% of the calls, at the cost of up to 100 tokens per gateway of imprecision.
* **Local negative cache**: rejected keys are refused locally until their retry time (Step 3).

**Latency.** Co-locate each region's Redis cluster with its gateways (same zone where possible), keep scripts O(1), and set tight client timeouts. The median added latency is one Redis round trip, about 0.5 ms.

**Multiple regions.** Requests from one client may arrive in several regions. Options:

| Approach | How | Accuracy | Added latency | Good for |
|---|---|---|---|---|
| Independent regional limits | Each region enforces the full limit (or a share of it) on its own | A client using R regions can get up to R× the limit | None | Per-second limits; most clients hit one region anyway (GeoDNS) |
| Single global counter | All regions call one home region | Exact | A cross-region round trip (tens to hundreds of ms) | Rare, expensive operations only |
| Local counting + asynchronous sync | Each region counts locally and periodically publishes its counts; the global usage is the sum (a per-region G-Counter, see [CRDTs](supp:conflict-resolution#crdts)) | Over-admission bounded by sync interval × rate | None | Daily and monthly quotas |

Our design uses regional token buckets for per-second limits and synced counters for daily quotas: a **Quota Sync** worker exchanges per-region totals every few seconds, and each region's script compares `local + remote` against the quota ([multi-region](supp:multi-region-and-disaster-recovery)).

**Edge protection.** The limiter protects the API from clients, not from floods. Volumetric attacks are absorbed by the CDN/WAF in front of the gateways, with coarse per-IP limits there; our gateway limits then deal with authenticated per-key fairness. Combine both with [back pressure](#back-pressure): if backends are overloaded, the gateway sheds load with 503 regardless of client budgets.

**Configuration distribution.** 50+ gateways in several regions must agree on rules within seconds. Publish versioned rule sets to a replicated configuration store; gateways report the version they run, so a stuck gateway is visible on the dashboard.

**Analytics.** Rejection samples and per-key counts flow to an analytics store, so customers can see their usage and support teams can answer "why was I throttled?" without digging through logs.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Token bucket or sliding window?** Token bucket for per-second API limits (allows bounded bursts, two numbers per key); fixed or sliding window counters for quotas that customers think of as "per day". Try both in the [rate limiter simulator](/toolkit/rate-limiter).
* **How do you limit concurrent requests instead of rate?** Increment a counter when a request starts and decrement when it ends, with a TTL or lease per request so crashed requests do not leak slots.
* **Should expensive endpoints cost more?** Yes: give each route a `cost` (tokens per call), so a bulk export can consume 50 tokens while a GET costs 1.
* **How do clients avoid hitting limits?** Read the remaining-budget headers, honour `Retry-After`, and retry with exponential backoff and jitter.
* **Why not keep counters only in gateway memory with sticky routing?** Consistent-hash routing by API key would work, but makes the load balancer key-aware and loses counts when instances change; a shared store is simpler to reason about.
* **How would you test it?** Load tests that confirm accuracy (a client at 2× its limit gets ~50% rejections), chaos tests that kill Redis shards, and shadow mode for every new rule.

### Common mistakes

* Read-then-write in application code without atomicity (`GET`, compare, `SET`), which over-admits under concurrency.
* Forgetting TTLs, so millions of idle keys accumulate.
* Multi-key scripts whose keys live in different Redis Cluster slots (no shared hash tag).
* Using gateway clocks inside the algorithm, which are skewed across machines.
* No decision on failing open or closed, or failing closed for everything and turning a Redis outage into an API outage.
* Rate limiting by IP only, unfair to users behind shared NAT, when authenticated keys are available.

## Source(s) and further reading

* [Scaling your API with rate limiters (Stripe)](https://stripe.com/blog/rate-limiters) — linked from the primer
* [RFC 6585: Additional HTTP Status Codes (429 Too Many Requests)](https://www.rfc-editor.org/rfc/rfc6585)
* [RateLimit header fields for HTTP (IETF draft)](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/)
* [Redis `EVAL` and Lua scripting](https://redis.io/docs/latest/commands/eval/) and [Redis `INCR`](https://redis.io/docs/latest/commands/incr/)
* [How we built rate limiting capable of scaling to millions of domains (Cloudflare)](https://blog.cloudflare.com/counting-things-a-lot-of-different-things/)
* [Rate limiting](supp:rate-limiting) — the algorithms in detail
