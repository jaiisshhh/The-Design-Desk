# Scaling: Vertical, Horizontal and Stateless

The primer's [performance vs scalability](#performance-vs-scalability) section defines a scalable service as one whose performance grows in proportion to the resources added, and its [horizontal scaling](#horizontal-scaling) section says scaling out on commodity machines beats scaling up, provided servers are stateless. This lesson builds on both: describing load and measuring performance, the real limits of scaling up and out, where state goes, scaling each tier, autoscaling, and the mathematical limits of adding machines. The primer's [scaling on AWS](primer:solutions/system_design/scaling_aws/README.md) solution shows the step-by-step evolution of one system; this lesson explains the principles behind each step.

## What scalability means

### Describe the load first

"Can it scale?" only makes sense once you say *what* grows. The numbers that describe demand are called **load parameters**, and they differ between systems:

* Requests per second, split by type (reads vs writes, cheap vs expensive endpoints).
* Concurrent users or open connections (crucial for chat and streaming).
* Data volume and its growth per day.
* Fan-out: how much work one request causes (a post delivered to 1,000 followers is 1,000 writes or 1,000 reads).
* Skew: whether load is spread evenly or concentrated on a few hot keys, users or hours.

A system can scale well on one parameter and badly on another: a design that handles 10× more users may collapse when one user gets 10 million followers. Back-of-the-envelope estimation (the primer's [appendix](#appendix) has the reference numbers) turns load parameters into machine counts.

### Measure performance as a distribution

Response times vary from request to request, so a single number such as the average hides what users experience. Use **percentiles**:

* **p50 (median)**: half of requests are faster. The "typical" experience.
* **p95, p99, p99.9**: the slowest 5%, 1% and 0.1% of requests start here. This **tail latency** is often what service-level objectives are written against, because the slowest requests often come from the heaviest users and the most complex pages.

Never average percentiles across servers (merge histograms instead), and remember that tails amplify. If one page calls 100 backends in parallel and each is slow 1% of the time, the page is slow whenever any one is slow: 1 − 0.99¹⁰⁰ ≈ **63%** of page loads. Dean and Barroso's *The Tail at Scale* describes this effect and mitigations such as hedged requests.

### Why load hurts latency

Latency does not rise gently with load. In the simplest queueing model (one server, random arrivals, an M/M/1 queue), mean response time is `S / (1 − ρ)`, where `S` is the service time and `ρ` the utilization: at 50% utilization requests take 2× the service time, at 90% they take 10×, and near 100% the queue grows without bound. This is why capacity plans target utilizations well below 100%, and it is the primer's distinction in action: a performance problem is slow at any load; a scalability problem is fast when idle and slow when busy ([latency vs throughput](#latency-vs-throughput)).

## Vertical vs horizontal scaling

**Vertical scaling (scale up)** moves the workload to a bigger machine: more CPU cores, memory, faster disks. **Horizontal scaling (scale out)** adds more machines and spreads the work across them.

| | Vertical (scale up) | Horizontal (scale out) |
|---|---|---|
| How | Bigger machine | More machines behind a [load balancer](#load-balancer) or partitioning scheme |
| Code changes | Usually none | Servers must be stateless or data must be partitioned |
| Ceiling | The largest machine you can buy or rent | Practically very high, limited by coordination and shared dependencies |
| Cost curve | Rises faster than capacity at the high end (premium hardware, licences priced per core) | Roughly linear in commodity units, plus the cost of the extra complexity |
| Failure domain | One machine: if it fails, everything fails | Losing one of N machines loses 1/N of capacity |
| Change process | Often needs a restart or failover to resize | Add or remove nodes while running |
| Consistency | Easy: one memory, one database, local transactions | Harder: network calls, replication lag, distributed coordination |
| Operational load | One box to manage | Fleet management, deployment, monitoring, service discovery |
| Good for | Databases early on, workloads hard to partition, quick wins | Stateless web and app tiers, caches, large data sets |

Vertical scaling deserves more respect than it gets in interviews: modern servers have very large core counts and memory, a well-tuned relational database on a big machine with read replicas carries many companies a long way, and it costs the least engineering time. The usual path is to scale up where it is easy (especially the database) and scale out where the workload allows (especially the stateless tiers).

## Stateless vs stateful services

A service is **stateless** if any instance can handle any request because nothing an instance remembers between requests is needed for correctness. A **stateful** service keeps data in memory or on local disk that later requests depend on: sessions, shopping carts, WebSocket connections, a database's rows.

### Where the state goes

| Option | How it works | Pros | Cons |
|---|---|---|---|
| **Sticky sessions** | Load balancer pins a user to one server (cookie or hash) | No code change; fast in-memory sessions | Uneven load; sessions lost when that server dies; slow draining and scale-in (see [load balancing](supp:topics/load-balancing-algorithms#session-affinity-vs-stateless-servers)) |
| **Shared session store** | Session in Redis/Memcached or a database, keyed by a session id cookie | Any server can serve any request; easy revocation | One more network hop per request; the store must be highly available |
| **Client-side token** | Signed (and optionally encrypted) cookie or token such as a JWT holds the session data | No server-side lookup; scales trivially | Size limits (browsers need only support about 4 KB per cookie, per RFC 6265); hard to revoke before expiry; never put secrets in an unencrypted token |
| **Database as the state** | Durable data such as carts and drafts are written straight to the database | Survives everything | Database load; latency per access |

The primer's advice is the second option: keep sessions in a central store such as a database or a persistent cache. Tokens are covered in [authentication and authorization](supp:authentication-and-authorization).

### Why statelessness enables autoscaling

When servers are interchangeable:

* A new instance is useful the moment it passes its health check; nothing has to be copied to it.
* Any instance can be terminated (scale-in, deploy, spot reclamation) without losing user data, so the fleet can shrink as freely as it grows.
* The load balancer can use any algorithm, and failures are handled by retrying on another instance.

The state does not disappear; it moves into specialized stores (databases, caches, queues, object storage). Scaling becomes two problems: cloning stateless servers (easy) and scaling those stores (hard).

```diagram
{
  "title": "Stateless tier with externalized state",
  "nodes": [
    { "id": "user", "type": "client", "label": "Users", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN", "x": 2, "y": 1 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 3 },
    { "id": "app1", "type": "service", "label": "App (stateless) 1", "x": 4, "y": 2 },
    { "id": "app2", "type": "service", "label": "App (stateless) 2", "x": 4, "y": 4 },
    { "id": "sess", "type": "cache", "label": "Session/cache store", "x": 6, "y": 1 },
    { "id": "queue", "type": "queue", "label": "Job queue", "x": 6, "y": 5 },
    { "id": "db", "type": "sql", "label": "SQL primary", "x": 8, "y": 2 },
    { "id": "replica", "type": "sql", "label": "Read replica", "x": 8, "y": 4 },
    { "id": "worker", "type": "worker", "label": "Workers", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "user", "to": "cdn", "label": "static" },
    { "from": "user", "to": "lb", "label": "dynamic" },
    { "from": "lb", "to": "app1" },
    { "from": "lb", "to": "app2" },
    { "from": "app1", "to": "sess" },
    { "from": "app2", "to": "sess" },
    { "from": "app1", "to": "db", "label": "writes" },
    { "from": "app2", "to": "replica", "label": "reads" },
    { "from": "app2", "to": "queue" },
    { "from": "queue", "to": "worker" }
  ]
}
```

## Scaling each tier

* **Web tier.** Serve static assets from a [CDN](supp:topics/cdn-in-depth) so they never reach your servers. Terminate TLS at the load balancer. Run web servers stateless behind a redundant load balancer.
* **Application tier.** Keep it stateless and scale it horizontally. Move slow work off the request path to [queues](#message-queues) and workers, which scale independently on queue depth. Split by function when teams or resource profiles diverge ([microservices](#microservices)).
* **Cache tier.** A cache in front of the database absorbs most reads. Scale it by partitioning keys across nodes with [consistent hashing](supp:consistent-hashing), and add replicas or local caching for hot keys. See [distributed caching](supp:topics/distributed-caching).
* **Database tier.** The hardest tier, so the usual order is: tune queries and indexes ([SQL tuning](#sql-tuning)), scale up, cache, add [read replicas](#master-slave-replication) for read-heavy loads, split by function ([federation](#federation)), and finally partition rows across machines ([sharding](#sharding); [partitioning in depth](supp:topics/partitioning-in-depth)). Watch connection counts: as the app tier scales out, each instance's connection pool multiplies. 200 instances with 20 connections each is 4,000 connections, while PostgreSQL's default `max_connections` is typically 100, so large fleets put a connection pooler (such as PgBouncer) in between. The primer lists this among the [disadvantages of horizontal scaling](#horizontal-scaling).

## Autoscaling

Autoscaling adds and removes instances automatically from a metric. The orchestration details (the Kubernetes formula, cluster autoscaling, deployment strategies) are in [Containers, Orchestration and Autoscaling](supp:containers-and-orchestration); this section covers how to reason about it.

### Choosing the metric and policy

* **CPU utilization** suits compute-bound services; **requests per second per instance** or **latency** suit I/O-bound ones; **queue depth** or age of the oldest message suits workers.
* **Target tracking** keeps a metric near a target (for example 60% CPU), adding capacity in proportion to the overshoot. **Step scaling** adds fixed amounts at thresholds. **Scheduled scaling** adds capacity before known peaks. **Predictive scaling** forecasts from past daily and weekly patterns.
* **Cooldowns and warm-up periods** stop the system from reacting again before the last change has taken effect. Without them it oscillates (flaps): adding too many instances, then removing too many. Scale out quickly, scale in slowly. (AWS's default cooldown for simple scaling policies, for example, is 300 seconds.)

### Scaling lag: a worked example

Autoscaling is never instant. Suppose traffic grows **5% per minute** during a morning ramp, and from the moment load rises it takes 3 minutes for the metric to cross its threshold and trigger, 4 minutes to boot an instance, and 1 minute for it to warm up and pass health checks: an **8-minute lag**.

During those 8 minutes, demand grows by 1.05⁸ ≈ **1.48×**. To avoid overload, the fleet must already be able to absorb 48% more traffic than it is carrying, which means running at no more than about 1 / 1.48 ≈ **68%** of its capacity. If the target is 90% utilization, the fleet will be overloaded for several minutes on every ramp. The levers are: lower the target, shorten the lag (smaller images, pre-baked machine images, faster start-up, warm pools of stopped instances), scale on a leading indicator (request rate rather than CPU), or schedule capacity before predictable peaks. Meanwhile [back pressure](#back-pressure) and load shedding ([resilience patterns](supp:resilience-patterns)) keep the overload from becoming an outage.

## The scale cube

Abbott and Fisher's *scale cube* names three independent ways to scale an application:

| Axis | What you split | Example | Solves | Costs |
|---|---|---|---|---|
| **X: clone** | Nothing; run N identical copies behind a load balancer | 20 stateless app servers | Request volume | Every copy still needs all the data; does not shrink the database problem |
| **Y: functional decomposition** | By function or noun (users, orders, search) | [Microservices](#microservices), [federation](#federation) | Code and team size; lets each part scale and fail independently | Network calls between services, distributed transactions, more operations |
| **Z: data partitioning** | By key: customer, region, user id | [Sharding](#sharding), cell-based architectures | Data size and write volume; limits blast radius to one partition | Routing layer, cross-partition queries, rebalancing, hot partitions |

Real systems combine the axes: services split by function (Y), each sharded by customer (Z), each shard served by cloned instances (X).

## Amdahl's law and the limits of parallelism

Adding machines speeds up only the part of the work that can run in parallel. **Amdahl's law** gives the best possible speed-up with *N* workers when a fraction *p* of the work parallelizes:

```text
speedup(N) = 1 / ((1 - p) + p / N)
```

With *p* = 0.95 (only 5% serial), 16 workers give 1 / (0.05 + 0.95/16) ≈ **9.1×**, not 16×, and no number of workers can exceed 1 / 0.05 = **20×**. In a request-serving system the analogue of the serial part is any resource every request must pass through one at a time (a single primary database, a global lock, a sequence generator, a leader): throughput can never exceed what that one resource can handle (the Universal Scalability Law's contention term models this).

Two refinements are worth knowing:

* **Gustafson's law** is more hopeful: we usually add machines to handle *bigger* problems (more users, more data), so the parallel part grows while the serial part stays small. Stateless web tiers fit this picture: more traffic is more independent requests, so the tier scales nearly linearly until it reaches a shared dependency.
* The **Universal Scalability Law** (Neil Gunther) adds a coherence cost: when workers must coordinate (lock contention, cache invalidation, consensus), throughput can *fall* as nodes are added, so keep cross-node coordination off the hot path.

### Disadvantage(s): scaling out

* Every network hop adds latency and a new way to fail; distributed systems need timeouts, retries and idempotency.
* Data consistency gets harder: replicas lag, caches go stale, transactions span machines ([consistency patterns](#consistency-patterns)).
* Operational cost rises: more machines to deploy, monitor and pay for, and autoscaling that must be tuned.
* Shared dependencies (the database, a cache, a third-party API) become the bottleneck, so cloning the app tier stops helping.

## From one user to millions

The primer's [scaling on AWS](primer:solutions/system_design/scaling_aws/README.md) solution walks through one system's growth in detail. The principle at each stage is the same loop: **measure, find the current bottleneck, apply the simplest fix, repeat**. In outline:

| Stage | Typical bottleneck | Typical fix |
|---|---|---|
| One box | Everything competes for one machine | Split the database onto its own machine; scale it up |
| First growth | Web server CPU, static file bandwidth | Static content to object storage and a CDN; several stateless web servers behind a load balancer |
| Read-heavy growth | Database reads | Cache (cache-aside) and read replicas |
| Spiky traffic | Paying for peak capacity all day | Autoscaling on the stateless tiers |
| Large scale | Database writes and data size, slow synchronous work | Sharding or NoSQL stores, queues and workers, splitting into services |

Do not jump to the last row: each step adds operational cost, and an interviewer will want to see that you add complexity only when the numbers require it.

## In an interview

* State the load parameters and do the arithmetic before choosing an architecture.
* Talk about latency as percentiles ("p99 under 200 ms"), not averages.
* Make the app tier stateless and say exactly where sessions and other state live.
* Scale the database deliberately: tune, scale up, cache, replicate, then partition, and say which bottleneck each step removes.
* Mention autoscaling with a sensible metric, plus headroom for scaling lag.
* Name the serial bottleneck (the single writer, the global lock) and how you would remove it.

## Source(s) and further reading

* [RFC 6265: HTTP State Management Mechanism](https://www.rfc-editor.org/rfc/rfc6265) — cookie size limits (§6.1)
* [A word on scalability (Werner Vogels)](http://www.allthingsdistributed.com/2006/03/a_word_on_scalability.html) — linked from the primer
* [Martin Kleppmann, *Designing Data-Intensive Applications*](https://dataintensive.net/), chapter 1 — load parameters and percentiles
* [Jeffrey Dean and Luiz André Barroso, *The Tail at Scale*](https://research.google/pubs/the-tail-at-scale/)
* [The Scale Cube (microservices.io)](https://microservices.io/articles/scalecube.html)
* [Amdahl's law](https://en.wikipedia.org/wiki/Amdahl%27s_law) and [Gustafson's law](https://en.wikipedia.org/wiki/Gustafson%27s_law)
* [M/M/1 queue](https://en.wikipedia.org/wiki/M/M/1_queue)
* [PostgreSQL: connection settings (`max_connections`)](https://www.postgresql.org/docs/current/runtime-config-connection.html)
* [Scaling cooldowns for Amazon EC2 Auto Scaling](https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-scaling-cooldowns.html)
* [AlgoMaster: Scalability](https://algomaster.io/learn/system-design/scalability)
* [AlgoMaster: Vertical vs Horizontal Scaling](https://algomaster.io/learn/system-design/vertical-vs-horizontal-scaling)
* [AlgoMaster: Stateful vs Stateless Architecture](https://blog.algomaster.io/p/stateful-vs-stateless-architecture)
