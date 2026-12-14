# Reliability, Fault Tolerance and Failover

The primer's [availability patterns](#availability-patterns) section introduces [fail-over](#fail-over), with active-passive and active-active pairs and hot vs cold standby, and its [availability in numbers](#availability-in-numbers) section gives downtime tables and the formulas for components in sequence and in parallel. This lesson builds on both. It defines the vocabulary precisely, does the arithmetic with realistic numbers, shows how to find single points of failure in a design, walks through a failover step by step, and covers the techniques that keep faults from turning into outages.

Related lessons cover the neighbouring ground, so this one does not repeat them:

* Circuit breakers, timeouts, retries and load shedding: [resilience patterns](supp:resilience-patterns).
* Regions, RTO/RPO and disaster recovery strategies: [multi-region architecture and disaster recovery](supp:multi-region-and-disaster-recovery).
* Metrics and alerting: [observability](supp:observability).

## Reliability, availability and durability

These three words are often used interchangeably, but they measure different things:

| Term | Question it answers | Typical measure |
|---|---|---|
| **Reliability** | How long does it run correctly before something goes wrong? | Probability of failure-free operation over a period; MTBF; failure rate |
| **Availability** | What fraction of the time (or of requests) can users use it? | Uptime %, or successful requests ÷ valid requests |
| **Durability** | Once data is acknowledged, will it still be there later? | Probability of not losing an object over a year (see [object storage durability](supp:blob-and-object-storage#how-durability-is-achieved)) |

They can diverge sharply:

* A service that crashes every hour but restarts in 1 second is **highly available** (3599 ÷ 3600 ≈ 99.97%) and **unreliable** (MTBF of one hour). Every in-flight request is lost each time.
* A service that never crashes but is taken down for 4 hours every Sunday for maintenance is **reliable** but only about 97.6% available (164 ÷ 168 hours).
* A cache can be **highly available and not durable at all**, which is fine because the database holds the truth.

### Faults vs failures

* A **fault** is one component deviating from its specification: a disk dies, a process crashes, a packet is dropped, a configuration value is wrong.
* A **failure** is the system as a whole not providing its service to users.
* **Fault tolerance** means preventing faults from becoming failures. You cannot prevent all faults, but you can contain them.

Faults come in several kinds, and the kind decides which defence works:

* **Transient, intermittent or permanent.** A transient fault is cured by a retry; a permanent one needs a replacement.
* **Crash, omission, timing or Byzantine.** A node stops; a node drops some messages; a node responds too late; a node responds wrongly or maliciously.
* **Independent or correlated.** Redundancy assumes independence. A software bug, a bad configuration push or a leap-second bug hits every replica at once, so three identical copies fail together. This is why staged rollouts and diversity matter as much as copies.

## MTBF, MTTR and the availability formula

* **MTBF** (mean time between failures): the average time a component runs between failures. (MTTF, mean time to failure, is used for parts that are replaced rather than repaired.)
* **MTTR** (mean time to repair or recover): the average time from failure until service is restored. It breaks down into time to **detect**, to **diagnose**, to **repair or fail over**, and to **verify**.

```text
Availability = MTBF / (MTBF + MTTR)
```

Worked numbers, using 8,766 hours per year (365.25 days):

| MTBF | MTTR | Availability | Downtime per year |
|---|---|---|---|
| 1,000 h | 1 h | 1000 ÷ 1001 = 99.90% | ≈ 8.8 h |
| 2,000 h | 1 h | 2000 ÷ 2001 = 99.95% | ≈ 4.4 h |
| 1,000 h | 6 min (0.1 h) | 1000 ÷ 1000.1 = 99.99% | ≈ 53 min |

Doubling MTBF halves downtime. Cutting MTTR tenfold buys a whole extra nine. In practice, faster detection, automated failover and quick rollback are usually cheaper than making components fail less often.

The same view explains why high targets force automation. A 99.99% target allows about 52.6 minutes of downtime per year. With four incidents a year, each must be fully resolved in about 13 minutes, which is hard to meet if a human has to be paged, wake up and log in before recovery even starts.

| Target | Downtime per year (8,766 h) |
|---|---|
| 99% | ≈ 3.65 days |
| 99.9% | ≈ 8.77 h |
| 99.95% | ≈ 4.38 h |
| 99.99% | ≈ 52.6 min |
| 99.999% | ≈ 5.3 min |

## Series and parallel availability, worked further

The primer gives the two basic formulas: multiply availabilities for components **in sequence**; multiply *un*availabilities for components **in parallel**. Here is what they imply.

**Sequences decay quickly.** A request that passes through a load balancer (99.99%), an application tier (99.95%) and a database (99.9%):

```text
0.9999 × 0.9995 × 0.999 = 0.99840  →  99.84%  ≈ 14 h of downtime per year
```

A request that synchronously touches 10 microservices, each at 99.9%, gets `0.999¹⁰ ≈ 0.990`, or 99.0%. That is about 3.65 days a year, worse than any single service. Deep synchronous call chains are an availability problem, not just a latency problem.

**Parallel redundancy helps quickly.** Two independent 99% servers give `1 − 0.01² = 99.99%`, and three give `1 − 0.01³ = 99.9999%`.

**"k out of n" is the realistic case.** If you need at least 2 of 3 servers (each 99%) to carry the load:

```text
P(all 3 up)         = 0.99³            = 0.970299
P(exactly 2 up)     = 3 × 0.99² × 0.01 = 0.029403
P(at least 2 up)                       = 0.999702  →  99.97%
```

That is far better than one server (99%), but well short of the 99.9999% the naive parallel formula would suggest, because you need two healthy servers, not one.

**Failover is not instant.** The parallel formula assumes a perfect, instant switch. Suppose a database primary has an MTBF of 1,000 hours and a standby takes over in 1 minute. Each failure then costs 1 minute instead of the hour needed to repair the primary:

```text
1000 / (1000 + 1/60) ≈ 99.998%
```

The failover mechanism (detector, promotion logic, client redirection) is itself a component in series. If it fails or is never tested, the redundancy is worth nothing. The formulas also assume **independent** failures. Correlated failures, such as a shared power feed or a shared bad deploy, make real numbers worse. Try variations in the [availability calculator](/toolkit/availability).

## Finding single points of failure

A **single point of failure (SPOF)** is any component whose loss alone causes a failure. To find one, walk every box *and every arrow* in the diagram and ask: "If this disappears right now, what happens to users?"

```diagram
{
  "title": "A design with three SPOFs",
  "nodes": [
    { "id": "users", "type": "client", "label": "Users", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "Managed DNS", "x": 2, "y": 1 },
    { "id": "lb", "type": "lb", "label": "Load balancer (SPOF)", "x": 2, "y": 3 },
    { "id": "app1", "type": "web", "label": "App server 1", "x": 4, "y": 2 },
    { "id": "app2", "type": "web", "label": "App server 2", "x": 4, "y": 3 },
    { "id": "app3", "type": "web", "label": "App server 3", "x": 4, "y": 4 },
    { "id": "sessions", "type": "cache", "label": "Session cache (SPOF)", "x": 6, "y": 1 },
    { "id": "db", "type": "sql", "label": "Primary DB (SPOF)", "x": 6, "y": 4 },
    { "id": "replica", "type": "sql", "label": "Read replica", "x": 8, "y": 4 }
  ],
  "edges": [
    { "from": "users", "to": "dns", "label": "resolve" },
    { "from": "users", "to": "lb" },
    { "from": "lb", "to": "app1" },
    { "from": "lb", "to": "app2" },
    { "from": "lb", "to": "app3" },
    { "from": "app1", "to": "sessions" },
    { "from": "app2", "to": "sessions" },
    { "from": "app3", "to": "sessions" },
    { "from": "app1", "to": "db" },
    { "from": "app2", "to": "db" },
    { "from": "app3", "to": "db" },
    { "from": "db", "to": "replica", "label": "async" }
  ]
}
```

Walking through it, with assumed availabilities: a single load balancer at 99.95%, each app server at 99.5%, the database primary at 99.9%, and the session cache at 99.9%. Every request needs a session.

* **App servers**: there are three, and any one can serve, so this tier is `1 − 0.005³ ≈ 99.99999%`. Not a SPOF.
* **Load balancer, session cache, primary DB**: each is alone and on every request's path. All three are SPOFs.
* **Read replica**: it exists, but nothing promotes it automatically, so it does not remove the database SPOF.
* **Total**: `0.9995 × 0.9999999 × 0.999 × 0.999 ≈ 99.75%`, about 22 hours of downtime a year.

Fixes:

* Run a pair of load balancers (or a managed one spread across zones): `1 − 0.0005² ≈ 99.99998%`.
* Add automated database failover, assumed here to bring the database tier to 99.99%.
* Make the session cache replicated, or degrade gracefully to "please sign in again", assumed 99.99%.

The new total is `≈ 0.99999975 × 0.9999999 × 0.9999 × 0.9999 ≈ 99.98%`, about 1.8 hours a year. The weakest serial component always dominates, so fix that first.

Look for **hidden SPOFs** too: a single availability zone, the DNS provider, a configuration or feature-flag service every request reads, the certificate that expires on one date, a shared message broker, the deployment pipeline, and the one engineer who knows how failover works.

## Redundancy

### Sizing: N+1, N+2, 2N

* **N+1**: if peak load needs N instances, run one more, so that one failure leaves enough capacity. For example, if 4 servers carry the peak, run 5.
* **N+2**: tolerate one planned outage (a deploy or maintenance) *and* one unplanned failure at the same time.
* **2N**: a full duplicate, such as a second zone or region able to carry everything. When spreading across zones, size each zone so that the remaining zones can absorb a lost one. With 3 zones, each must handle 50% of peak, not 33%.

### Active-active vs active-passive

* **Active-passive**: one copy serves and the other waits. It is simpler, avoids write conflicts, and wastes the standby's capacity.
* **Active-active**: all copies serve. Capacity is used, and a failure only removes a share. Writes must be partitioned or reconciled ([replication in depth](supp:topics/replication-in-depth)), and each copy needs headroom to absorb the others' load.

### Cold, warm and hot standby

| Standby | State while waiting | Typical takeover | Cost | Data at risk |
|---|---|---|---|---|
| Cold | Not running; provisioned or restored from backup on failure | Minutes to hours | Lowest | Everything since the last backup |
| Warm | Running and receiving replicated data, not serving traffic, possibly smaller | Seconds to minutes | Medium | Replication lag |
| Hot | Fully running and in sync (often synchronous replication), ready to serve | Seconds | Highest | None with synchronous replication |

The multi-region lesson applies the same spectrum to whole regions (backup and restore, pilot light, warm standby, multi-site).

## Failover, step by step

1. **Detect.** Health checks or heartbeats stop arriving and a timeout fires. Use several observers in different places, so that one monitor's network problem does not trigger a failover. The trade-off between detection speed and false positives is covered in [heartbeats, service discovery and gossip](supp:topics/membership-and-discovery).
2. **Decide.** Exactly one authority must decide, ideally by quorum: a consensus store (etcd, ZooKeeper, Consul) holding a leader key with a lease, as tools such as Patroni do for PostgreSQL. An isolated node must never promote itself ([consensus and quorums](supp:consensus-and-quorums)).
3. **Fence the old primary.** Make sure it cannot keep accepting writes. Revoke its lease, cut it off at the network, power it off ("STONITH": shoot the other node in the head), or have storage reject its stale fencing token ([distributed locks and leases](supp:topics/distributed-locking)).
4. **Promote.** Pick the most up-to-date replica (the highest log position), let it apply any log it has received, and make it writable. With asynchronous replication, writes the old primary acknowledged but never shipped are lost. The primer lists this under [failover disadvantages](#fail-over).
5. **Reconfigure.** Point the remaining replicas at the new primary.
6. **Redirect clients.** Move a virtual IP (the primer's "takes over the active's IP address"), update a proxy or service registry, or change DNS, which is delayed by the TTL. Clients must reconnect and retry, so writes need idempotency keys ([idempotency](supp:distributed-transactions-and-idempotency#idempotency)).
7. **Verify, then fail back deliberately.** Confirm that the new primary serves traffic. Rebuild the old node as a replica, and fail back later, under control, rather than automatically.

### Failover risks

* **Split brain**: two nodes both act as primary and accept conflicting writes, for example because a partition hid the old primary rather than killing it. Prevent it with quorum decisions plus fencing, never with timeouts alone.
* **Flapping**: a marginal node or a flaky network causes repeated failovers back and forth, each with its own disruption and possible data loss. Mitigations are requiring several consecutive failed checks, enforcing a minimum interval between automatic failovers, disabling automatic failback, and handing control to a human after a second failover in a short window.
* **The cure as the cause**: a standby with cold caches or too little capacity collapses under the full load, or a rarely exercised failover path has a bug. Test failover regularly.

## Fault-tolerance techniques

* **Replication**: keep copies of data and services so that losing one loses nothing ([replication in depth](supp:topics/replication-in-depth)).
* **Checkpointing**: periodically save the state to durable storage. After a crash, restart from the last checkpoint and replay only the input that came after it. Databases checkpoint so that write-ahead-log replay stays short, stream processors snapshot operator state, and long batch jobs re-run only failed tasks ([MapReduce paper notes](supp:papers/2-mapreduce)). Frequent checkpoints cost overhead; infrequent ones lengthen recovery.
* **Idempotent retries**: let a request be retried safely after a timeout, which is what makes transient faults invisible ([resilience patterns](supp:resilience-patterns) covers backoff and jitter).
* **Graceful degradation**: drop optional features instead of failing the page. Serve cached or default results and queue work for later.
* **Bulkheads**: isolate resources (thread pools, connection pools, instances) per dependency or per customer class, so that one problem cannot consume everything.
* **Static stability**: the data plane keeps working with its last known good configuration when the control plane (the system that changes configuration or launches capacity) is down. Pre-provision capacity instead of relying on scaling up during a zone failure.

## Failure domains and blast radius

A **failure domain** is a set of components that can fail together: a host, a rack, a zone, a region (see the multi-region lesson for the full hierarchy). The **blast radius** is how much of the system, or how many users, one failure affects. Redundancy keeps the service up; blast-radius reduction keeps the inevitable failures *small*.

* **Cells**: split the system into several complete, independent copies of the stack, each serving a fixed subset of customers, behind a thin routing layer that maps customer → cell. A bad deploy, a poison request or an overload takes down one cell, not everyone. Cell sizes are capped, so each cell can be tested at its maximum size. The costs are a very critical router, harder cross-cell features, and some wasted capacity.
* **Shuffle sharding**: give each customer a random small set of workers. With 8 workers and 2 per customer there are `C(8,2) = 28` distinct pairs. A customer whose traffic kills its two workers affects only customers who share at least one of them, and only a customer with the *same* pair (about 1 in 28) loses all of its capacity.
* **Staged rollouts**: deploy to one host, then one cell or zone, then more, watching health metrics between stages. Most correlated failures come from changes.

## SLIs, SLOs, SLAs and error budgets

Reliability work needs a target. An **SLI** measures what users experience (for example, the fraction of successful requests faster than 300 ms). An **SLO** sets the target for it (99.9% over 30 days). An **SLA** is the contractual promise, usually looser. The **error budget**, `1 − SLO`, is the unreliability you are allowed. While budget remains, ship features; when it runs out, spend effort on reliability. Choose the target from what users need, because each extra nine costs roughly an order of magnitude more effort. Details and alerting are in [observability](supp:observability#slis-slos-and-slas).

## Chaos testing

Redundancy that has never been exercised is a hypothesis. **Chaos engineering** tests it with controlled experiments:

1. Define the **steady state** in terms of an SLI (for example, checkout success rate).
2. Hypothesize that it will hold when a fault occurs.
3. **Inject a realistic fault**: kill an instance, add 200 ms of latency to a dependency, drop a zone, fill a disk, skew a clock, or revoke a certificate.
4. **Limit the blast radius**: start in staging or with a small share of production traffic, and have an abort switch.
5. Compare the result with the hypothesis, fix what broke, and automate the experiment so that it keeps running.

Netflix's Chaos Monkey, which randomly terminates production instances, made the practice famous. **Game days** apply the same idea to people and processes, by rehearsing a failover with the on-call team watching.

### Disadvantage(s): redundancy and automatic failover

* Duplicate capacity and cross-zone traffic cost money, and active-passive standbys sit idle.
* Every redundant path adds complexity, and complexity causes outages of its own (split brain, flapping, failover bugs).
* Redundancy does not protect against correlated faults such as bugs, bad configuration or operator error. Those need staged rollouts, cells and fast rollback.

## In an interview

* State a target early: "99.95% for reads, writes can degrade", and convert it to a downtime budget.
* After drawing the design, **walk it for SPOFs** out loud, including the load balancer, the database primary, caches on the critical path, and a single zone.
* For each stateful component, say how failover works: who detects, who decides, how the old primary is fenced, how clients find the new one, and what data can be lost.
* Use the math: series components multiply down, redundancy multiplies unavailability, and MTTR is often the cheapest lever.
* Mention blast radius (cells, staged rollouts) and how you would prove it all works (chaos experiments, game days).

## Source(s) and further reading

* [AlgoMaster: Availability](https://algomaster.io/learn/system-design/availability)
* [AlgoMaster: Reliability](https://algomaster.io/learn/system-design/reliability)
* [AlgoMaster: Single Point of Failure (SPOF)](https://algomaster.io/learn/system-design/single-point-of-failure-spof)
* [Cockroach Labs: What is fault tolerance](https://www.cockroachlabs.com/blog/what-is-fault-tolerance/)
* [Embracing Risk](https://sre.google/sre-book/embracing-risk/) and [Service Level Objectives](https://sre.google/sre-book/service-level-objectives/) (Google SRE book)
* [Workload isolation using shuffle-sharding (Amazon Builders' Library)](https://aws.amazon.com/builders-library/workload-isolation-using-shuffle-sharding/)
* [Static stability using Availability Zones (Amazon Builders' Library)](https://aws.amazon.com/builders-library/static-stability-using-availability-zones/)
* [Principles of Chaos Engineering](https://principlesofchaos.org/)
* [Patroni: PostgreSQL high availability with a distributed configuration store](https://github.com/patroni/patroni)
