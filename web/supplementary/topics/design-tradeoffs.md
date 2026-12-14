# Common System Design Trade-offs

The primer opens with two trade-offs, [performance vs scalability](#performance-vs-scalability) and [latency vs throughput](#latency-vs-throughput), and then returns to trade-offs in almost every section. This lesson collects the fifteen pairs that interviewers probe most often. For each one it explains what the two sides mean, when to choose each, and gives one concrete example and a link to the lesson that goes deeper. Treat it as a map of the course.

## A framework for discussing any trade-off

A trade-off answer is judged on reasoning, not on which side you pick. Use the same five steps every time:

1. **Name both options** in one sentence each, so the interviewer knows you understand them.
2. **Find the deciding requirement**: read/write ratio, latency target, consistency need, traffic shape, team size or budget.
3. **Choose, and state the cost**: "I'll take X; the price is Y."
4. **Mitigate the cost**: "To limit Y, I'll add Z."
5. **Say when you would switch**: "If writes grew 10×, I'd revisit this."

For example: "Feeds will be precomputed with fan-out on write, because reads outnumber writes heavily and we want fast timelines. The cost is write amplification for accounts with millions of followers, so those accounts use fan-out on read instead. If most users followed celebrities, I'd shift further toward pull."

## Execution and communication

### Concurrency vs parallelism

* **Concurrency** is *structuring* a program so that many tasks make progress in overlapping time periods, for example by interleaving them on one core while each waits for I/O.
* **Parallelism** is *executing* several tasks at the same instant on multiple cores or machines.

Choose concurrency (async I/O, event loops, threads) for **I/O-bound** work such as web servers and API fan-out. Choose parallelism (multiple processes, cores or machines) for **CPU-bound** work such as encoding, compression and model training. Most servers need both: one process (or thread) per core for parallelism, each running an event loop for concurrency.

```python
import asyncio
from concurrent.futures import ProcessPoolExecutor


async def fetch(i):
    await asyncio.sleep(0.1)              # stands in for a 100 ms network call
    return i


def crunch(n):
    return sum(k * k for k in range(n))   # pure CPU work


async def main():
    # Concurrency: 100 waits overlap on one thread, so this takes ~0.1 s, not 10 s.
    results = await asyncio.gather(*(fetch(i) for i in range(100)))
    assert results == list(range(100))
    # Parallelism: CPU-bound work runs in worker processes (separate processes in CPython),
    # and run_in_executor keeps the event loop free while they work.
    loop = asyncio.get_running_loop()
    with ProcessPoolExecutor() as pool:
        totals = await asyncio.gather(
            *(loop.run_in_executor(pool, crunch, 2_000_000) for _ in range(4))
        )
    assert len(totals) == 4


if __name__ == "__main__":
    asyncio.run(main())
```

In standard CPython builds, the global interpreter lock prevents threads from running Python code in parallel, which is why the example uses processes for CPU work. **Deeper:** Rob Pike's talk (in the sources) and the primer's [asynchronism](#asynchronism) section.

### Synchronous vs asynchronous communication

| | Synchronous (request/response) | Asynchronous (queue or event) |
|---|---|---|
| Caller | Waits for the answer | Continues immediately |
| Coupling | Both sides must be up | Broker absorbs outages and spikes |
| Result | Immediate, easy to reason about | Later; needs status checks or callbacks |

Use synchronous calls when the user needs the answer now (login, checkout price). Use asynchronous messaging for slow or failure-prone work and for side effects (sending email, transcoding video, updating search indexes). **Example:** an upload API stores the file, enqueues a "transcode" job and returns `202 Accepted`. **Deeper:** the primer's [asynchronism](#asynchronism) and [messaging in depth](supp:topics/messaging-in-depth).

### Push vs pull

The producer sends data as soon as it exists (**push**), or the consumer asks for it when it wants it (**pull**).

| Area | Push | Pull |
|---|---|---|
| Feeds | Fan-out on write: precompute each follower's timeline | Fan-out on read: merge followees' posts at read time |
| Metrics | Agents send to a collector (StatsD style) | Collector scrapes targets (Prometheus style) |
| CDNs | You upload content to the CDN ([push CDNs](#push-cdns)) | The CDN fetches from the origin on a miss ([pull CDNs](#pull-cdns)) |

Push gives fresher data and faster reads, but it wastes work on consumers who never look and can overwhelm slow consumers. Pull lets each consumer control its own rate and keeps the producer simple, but adds read latency and polling cost. **Example:** a timeline service pushes posts from ordinary users and pulls posts from celebrities at read time. **Deeper:** [Twitter timeline solution](primer:solutions/system_design/twitter/README.md), [CDN in depth](supp:topics/cdn-in-depth).

### Long polling vs WebSockets

* **Long polling**: the client sends an HTTP request, and the server holds it open until there is data or a timeout. The client then immediately asks again.
* **WebSockets** (RFC 6455): one HTTP request is upgraded to a persistent, full-duplex connection over which either side can send messages at any time.

Long polling works through every proxy and needs no special infrastructure, but every message costs a new request with full headers. WebSockets give low latency in both directions, but you must manage long-lived connections, load balancing for them, and reconnection. **Choose** long polling for infrequent updates or restrictive networks, and WebSockets for chat, multiplayer games and collaborative editing. Server-Sent Events are the middle option when only the server pushes. **Deeper:** [real-time communication](supp:real-time-communication).

### REST vs RPC

REST models **resources** manipulated through uniform HTTP verbs. RPC exposes **actions** as remote function calls (gRPC, Thrift). REST is cacheable, readable and universal, so it suits public APIs. RPC has compact binary encodings, strict schemas and streaming, so it suits high-volume internal service-to-service traffic. **Example:** a public `GET /orders/42` for partners, and gRPC between the order and inventory services. **Deeper:** the primer's [RPC vs REST comparison](#rpc-and-rest-calls-comparison).

## State and data

### Stateful vs stateless

A **stateless** server keeps no client data between requests: sessions live in a shared cache, a database or a signed token. Any instance can serve any request, so you scale by adding clones, and a crash loses nothing. A **stateful** server keeps data in memory or on local disk (WebSocket connections, game rooms, database shards). It is faster for that state, but requests must be routed to the right node, and failover must move or rebuild the state. **Choose** stateless for the web and API tiers by default, and push state down into purpose-built stores. **Deeper:** [scaling in depth](supp:topics/scaling-in-depth).

### Strong vs eventual consistency

* **Strong**: every read sees the latest acknowledged write. This needs coordination (synchronous replication or consensus), which adds latency on every operation.
* **Eventual**: replicas converge if writes stop. Reads are fast and local, but they may be stale.

Even with no network fault, you choose between latency and consistency on every request (the "else" half of PACELC). **Choose** strong consistency for balances, inventory decrements and uniqueness constraints. Choose eventual consistency for likes, view counts, feeds and search indexes. **Example:** a bank ledger uses a strongly consistent primary, while the "recent transactions" widget reads from a lagging replica. **Deeper:** [consistency models and PACELC](supp:consistency-models-and-pacelc), [consistency patterns](#consistency-patterns).

### Consistency vs availability during partitions

When a network partition splits replicas, the [CAP theorem](#cap-theorem) forces a choice. A **CP** system refuses or blocks requests on the minority side so that no one reads stale data. An **AP** system keeps answering on both sides and reconciles conflicts afterwards. This differs from the previous pair: that pair is about everyday latency, and this one is about behaviour during a failure. **Example:** a lock service or leader election must be CP (two leaders are worse than none), while a shopping cart can be AP and merge divergent carts later. **Deeper:** [conflict resolution](supp:conflict-resolution), [replication in depth](supp:topics/replication-in-depth).

### Normalization vs denormalization

**Normalized** schemas store each fact once and join tables at read time. Writes are simple and the data stays consistent, but reads need joins. **Denormalized** schemas copy data into the shape reads need, so reads are fast and join-free, but every copy must be updated on each write. **Choose** normalization for write-heavy, integrity-critical data. Denormalize read-heavy paths, especially once the data is sharded and joins cross machines. **Example:** storing `author_name` on every comment row avoids a join on each page view, at the cost of rewriting comments when an author renames. **Deeper:** the primer's [denormalization](#denormalization).

### SQL vs NoSQL

| | SQL (relational) | NoSQL (key-value, document, wide-column, graph) |
|---|---|---|
| Schema | Fixed, enforced | Flexible, per item |
| Queries | Joins, ad hoc queries, secondary indexes | Optimized for known access patterns |
| Transactions | Multi-row ACID | Often single-item or limited |
| Scaling writes | Harder (sharding is manual) | Built-in partitioning |

**Choose** SQL for structured, relational data with transactions and unknown future queries. Choose NoSQL for huge scale, simple access patterns, or a flexible schema. **Example:** orders and payments in PostgreSQL, and a user activity log in a wide-column store. **Deeper:** the primer's [SQL or NoSQL](#sql-or-nosql).

### Read-through vs write-through caching

These two strategies answer different questions, so they are often used together:

* **Read-through** decides *how misses are filled*. On a miss, the cache layer itself loads the value from the database and stores it. In cache-aside, the application does this instead.
* **Write-through** decides *what happens on writes*. The write goes to the cache, which synchronously writes the database before acknowledging.

Read-through simplifies application code for read-heavy data, but the first read of each key is slow, and data can go stale without invalidation. Write-through keeps the cache fresh, but every write pays two writes, and the cache fills with data that may never be read. **Write-behind** acknowledges after the cache write and persists later: writes are fast, but data can be lost if the cache fails first. **Example:** a product catalog uses read-through with a TTL, and a user-settings service uses write-through so a user always sees their latest settings. **Deeper:** [distributed caching](supp:topics/distributed-caching), the primer's [cache-aside](#cache-aside) and [write-through](#write-through).

## Performance and scale

### Latency vs throughput

**Latency** is the time for one operation. **Throughput** is operations per unit of time. Little's law links them: requests in flight = throughput × latency. Techniques that raise throughput, such as **batching**, buffering and deep queues, often raise latency, because each item waits for its batch. **Choose** low latency for interactive paths and high throughput for background pipelines. **Example:** a Kafka producer that waits a few milliseconds (`linger.ms`) to fill larger batches sends far more messages per second, and each message arrives slightly later. **Deeper:** the primer's [latency vs throughput](#latency-vs-throughput).

### Vertical vs horizontal scaling

| | Vertical (scale up) | Horizontal (scale out) |
|---|---|---|
| How | A bigger machine | More machines |
| Limit | Largest available machine; cost rises steeply | Practically unbounded |
| Complexity | None in the application | Statelessness, load balancing, sharding |
| Failure | Single point of failure | Redundancy built in |

Scale up first when it is cheap, especially for databases, where sharding is costly. Scale out for stateless tiers and once a single machine is not enough. **Example:** move the primary database to a larger instance before considering sharding, but run the API tier as many small instances behind a load balancer. **Deeper:** the primer's [horizontal scaling](#horizontal-scaling) and [scaling in depth](supp:topics/scaling-in-depth).

### Batch vs stream processing

**Batch** jobs process a bounded dataset on a schedule, so results are hours old but the work is simple, efficient and easy to rerun. **Stream** processing handles unbounded events as they arrive, with second-level freshness but harder problems: state, late events, exactly-once processing. **Choose** batch for billing runs, reports and model training. Choose streams for fraud detection, live dashboards and alerting. **Example:** a nightly batch job computes invoices, while a stream job scores each card payment for fraud within seconds. **Deeper:** [batch and stream processing](supp:batch-and-stream-processing).

## Strategy

### Build vs buy

**Building** gives full control and no license fees, but it costs engineering time to create, operate and maintain forever. **Buying** (a managed service, SaaS or open-source product) ships faster and offloads operations, but it brings recurring cost, less control and possible lock-in. **Choose** to build what differentiates your product and buy commodity pieces. **Example:** a start-up uses a managed database, authentication provider and message queue, and builds its own recommendation engine. In interviews, saying "I'd use a managed queue here" is acceptable as long as you can explain what it does inside.

## In an interview

* **Never answer "it depends" alone.** Say what it depends on, then pick.
* **Tie every choice to a number or requirement** from your scoping step.
* **Mix options per path**: strong consistency for payments and eventual for feeds in the same design is a sign of maturity, not indecision.
* **Volunteer the downside** before the interviewer asks, and give your mitigation.

## Summary table

| Trade-off | Choose the first when… | Choose the second when… | Deeper |
|---|---|---|---|
| Concurrency vs parallelism | Work is I/O-bound | Work is CPU-bound | [Asynchronism](#asynchronism) |
| Sync vs async | The caller needs the answer now | Work is slow, spiky or a side effect | [Messaging](supp:topics/messaging-in-depth) |
| Push vs pull | Freshness and fast reads matter | Consumers vary in rate or interest | [CDN](supp:topics/cdn-in-depth) |
| Long polling vs WebSockets | Updates are rare or networks restrictive | Two-way, low-latency messaging is needed | [Real-time](supp:real-time-communication) |
| REST vs RPC | Public, cacheable APIs | Internal, high-volume calls | [RPC vs REST](#rpc-and-rest-calls-comparison) |
| Stateful vs stateless | State must sit next to compute | By default, for elastic tiers | [Scaling](supp:topics/scaling-in-depth) |
| Strong vs eventual | Money, inventory, uniqueness | Counters, feeds, search | [PACELC](supp:consistency-models-and-pacelc) |
| Consistency vs availability (partition) | Wrong answers are worse than none | Any answer beats an error | [CAP](#cap-theorem) |
| Normalization vs denormalization | Write-heavy, integrity-critical | Read-heavy, sharded | [Denormalization](#denormalization) |
| SQL vs NoSQL | Relations, transactions, ad hoc queries | Massive scale, known access patterns | [SQL or NoSQL](#sql-or-nosql) |
| Read-through vs write-through | Simplify read-heavy miss handling | Keep the cache fresh on writes | [Caching](supp:topics/distributed-caching) |
| Latency vs throughput | Interactive paths | Background pipelines | [Primer](#latency-vs-throughput) |
| Vertical vs horizontal | Cheap headroom, hard-to-shard databases | Stateless tiers, beyond one machine | [Horizontal scaling](#horizontal-scaling) |
| Batch vs stream | Hours-old results are fine | Seconds matter | [Batch and stream](supp:batch-and-stream-processing) |
| Build vs buy | It differentiates the product | It is a commodity | [Interview approach](#how-to-approach-a-system-design-interview-question) |

## Source(s) and further reading

* [Concurrency is not parallelism (Rob Pike, Go blog)](https://go.dev/blog/waza-talk)
* [The WebSocket Protocol (RFC 6455)](https://datatracker.ietf.org/doc/html/rfc6455)
* [Prometheus overview](https://prometheus.io/docs/introduction/overview/)
* [Little's law (Wikipedia)](https://en.wikipedia.org/wiki/Little%27s_law)
* [PACELC theorem (Wikipedia)](https://en.wikipedia.org/wiki/PACELC_theorem)
* [Kafka producer configuration: linger.ms](https://kafka.apache.org/documentation/#producerconfigs_linger.ms)
* [AlgoMaster: Top 15 System Design Trade-offs](https://blog.algomaster.io/p/system-design-top-15-trade-offs)
* [AlgoMaster: Concurrency vs Parallelism](https://blog.algomaster.io/p/concurrency-vs-parallelism)
* [AlgoMaster: Push vs Pull Architecture](https://blog.algomaster.io/p/af5fe2fe-9a4f-4708-af43-184945a243af)
* [AlgoMaster: Synchronous vs Asynchronous Communication](https://blog.algomaster.io/p/aec1cebf-6060-45a7-8e00-47364ca70761)
* [AlgoMaster: Long Polling vs WebSockets](https://blog.algomaster.io/p/long-polling-vs-websockets)
* [AWS: Throughput vs Latency](https://aws.amazon.com/compare/the-difference-between-throughput-and-latency/)
