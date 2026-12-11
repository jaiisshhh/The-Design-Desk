# Design a Distributed Message Queue (Kafka-style)

*Design a durable, horizontally scalable messaging system in which many producers append messages to named topics and many independent consumer groups read them, in order, at their own pace, and can rewind to re-read history. The primer introduces [message queues](#message-queues) such as Redis, RabbitMQ and SQS that delete a message once it is consumed; here we design the other family, the **log-based broker** popularized by Apache Kafka, where a topic is a partitioned, replicated, append-only log ([log-based brokers](supp:event-driven-architecture#log-based-brokers-kafka-and-similar)).*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Producer** publishes messages to a topic; messages with the same key stay in order
* **Consumer group** reads a topic; each message is processed by one member of the group, and every group gets every message
* **Consumer** controls its position (offset) and can replay from an earlier offset or timestamp
* **Service** retains messages for a configurable period (or keeps the latest value per key) regardless of whether they were consumed
* **Service** never loses an acknowledged message when a single broker fails
* **Operator** creates topics with a partition count and replication factor, and adds brokers to grow capacity

#### Out of scope

* Per-message routing rules, priorities and delayed delivery (features of traditional brokers)
* Cross-topic transactions and exactly-once stream processing (discussed briefly)
* Schema management, authentication and authorization
* Synchronous replication across regions

### Constraints and assumptions

#### State assumptions

* Average ingest **500,000 messages per second**, peak 2× (1 million per second)
* Average message size **1 KB** (compression ignored to stay conservative)
* Replication factor **3**; retention **7 days**
* On average **3 consumer groups** read each message (fan-out 3)
* End-to-end latency (produce → consume) under 100 ms at p99 for consumers that keep up
* Brokers: 48 TB of disk each, filled to at most ~40 TB; 10 Gbit/s network

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Ingest bandwidth: 500,000 × 1 KB = **500 MB/s** (1 GB/s at peak)
* Messages per day: 500,000 × 86,400 = **43.2 billion**
* Bytes per day: 43.2 billion × 1 KB = 43.2 TB; × 3 replicas = **129.6 TB written to disk per day**
* Retained data: 129.6 TB × 7 days ≈ **907 TB (~0.9 PB)**
* Network inside the cluster: replication adds 2 × 500 MB/s = 1 GB/s of broker-to-broker traffic
* Consumer egress: 3 groups × 500 MB/s = **1.5 GB/s**
* Broker count
    * By storage: 907 TB / 40 TB ≈ 22.7 → **23 brokers**
    * By network: each broker would carry (1.5 GB/s egress + 1 GB/s replication out) / 23 ≈ 109 MB/s out, and (500 MB/s + 1 GB/s) / 23 ≈ 65 MB/s in — well below a 10 Gbit/s (~1.25 GB/s) link, even at 2× peak
    * **Retention, not throughput, sets the cluster size** — a hint that tiered storage (Step 4) would pay off

Handy conversion guide:

* 86,400 seconds per day; about 2.5 million seconds per month

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Log-based message queue: high-level design",
  "nodes": [
    { "id": "prod", "type": "client", "label": "Producers", "x": 0, "y": 3 },
    { "id": "b1", "type": "stream", "label": "Broker 1 (P0 leader)", "x": 3, "y": 1 },
    { "id": "b2", "type": "stream", "label": "Broker 2 (P1 leader)", "x": 3, "y": 3 },
    { "id": "b3", "type": "stream", "label": "Broker 3 (P2 leader)", "x": 3, "y": 5 },
    { "id": "ctrl", "type": "service", "label": "Controller Quorum", "x": 1, "y": 6 },
    { "id": "ga", "type": "worker", "label": "Group A consumers", "x": 6, "y": 2 },
    { "id": "gb", "type": "worker", "label": "Group B consumers", "x": 6, "y": 4 },
    { "id": "app", "type": "service", "label": "Downstream services", "x": 8, "y": 3 }
  ],
  "edges": [
    { "from": "prod", "to": "b1", "label": "produce P0" },
    { "from": "prod", "to": "b2", "label": "produce P1" },
    { "from": "prod", "to": "b3", "label": "produce P2" },
    { "from": "b1", "to": "b2", "label": "follower fetch" },
    { "from": "b2", "to": "b3", "label": "follower fetch" },
    { "from": "ctrl", "to": "b3", "label": "metadata" },
    { "from": "b1", "to": "ga", "label": "fetch" },
    { "from": "b2", "to": "gb", "label": "fetch" },
    { "from": "ga", "to": "app" },
    { "from": "gb", "to": "app" }
  ]
}
```

* A **topic** is split into **partitions**. Each partition is an ordered, append-only log stored on one **leader** broker and copied to followers on other brokers.
* **Producers** ask any broker for metadata (which broker leads which partition), then send batches directly to the partition leaders. No load balancer sits in the data path.
* **Followers** replicate by fetching from the leader, just like consumers do.
* A small **controller quorum** (Raft-based in recent Kafka versions, ZooKeeper in older ones) stores cluster metadata and elects partition leaders when brokers fail ([consensus](supp:consensus-and-quorums)).
* **Consumers** in a group split the partitions among themselves and pull messages by offset; each group tracks its own offsets.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Producer publishes messages to a topic

API (a binary protocol over TCP in practice):

```
Produce(topic="orders", partition=7, acks="all",
        producer_id=4021, base_sequence=118,
        batch=[{key, value, headers, timestamp}, ...])
→ { base_offset: 9_812_331 }
```

**Choosing a partition.** If the message has a key, `partition = hash(key) mod partition_count`, so all messages for `order_123` land in the same partition and keep their order. Without a key the producer spreads batches across partitions. Ordering is guaranteed **only within a partition**; that is the price of parallelism. Increasing the partition count later changes the key→partition mapping, so plan the count up front for the expected peak (for example, if one consumer instance handles 5 MB/s and a topic carries 100 MB/s, it needs at least 20 partitions).

**Batching and compression.** The producer buffers messages per partition for a few milliseconds (or until a batch reaches a size limit), compresses the batch, and sends it in one request. Batching turns millions of tiny writes into thousands of large sequential ones; the broker stores the compressed batch as-is.

**Durability choice (`acks`).**

| `acks` | Producer is answered after | Risk |
|---|---|---|
| `0` | The request is sent | Messages lost silently on any failure |
| `1` | The leader appended it | Lost if the leader dies before followers copy it |
| `all` | All **in-sync replicas** appended it | No loss while at least one in-sync replica survives; but if the ISR has shrunk to the leader alone, this is no safer than `acks=1` (hence `min.insync.replicas`, below) |

**Idempotent producer.** A producer that times out and retries could append the same batch twice. Each producer gets a **producer id** and numbers its batches per partition with a **sequence number**. The leader remembers the recent sequence numbers per producer and partition, acknowledges a duplicate without appending it again, and rejects a gap, so retries also cannot reorder batches that were in flight together. This turns "at least once" into "exactly once per partition" for retries within one producer session; a restarted producer gets a new id unless it uses transactions with a stable transactional id ([idempotency](supp:distributed-transactions-and-idempotency#idempotency)).

### Use case: Broker stores and retains messages

Each partition is a directory of **segments**. Only the newest segment is written to; older ones are immutable.

```text
/data/orders-7/
  00000000000009000000.log        # records with offsets 9,000,000 … (append-only)
  00000000000009000000.index      # sparse: every ~4 KB, offset → byte position in .log
  00000000000009000000.timeindex  # sparse: timestamp → offset (for "replay from 10:00")
  00000000000009812000.log        # active segment, named after its first offset
```

* **Append**: write the batch to the end of the active segment (sequential I/O) and update the sparse indexes. The OS page cache absorbs writes; durability comes from replication rather than an `fsync` per message.
* **Read at offset X**: pick the segment whose base offset ≤ X (binary search over file names), look up the nearest index entry ≤ X, scan forward a few KB. Consumers that keep up read from the **page cache**, and the broker can send file bytes to the socket with zero-copy (`sendfile`), skipping user space.
* **Retention by time or size**: delete **whole segments** whose newest message is older than 7 days. Deleting a file is far cheaper than deleting individual messages.
* **Log compaction** (for "latest state" topics such as user profiles): a background cleaner keeps only the newest record for each key and, after a configurable delay, drops keys whose latest record is a tombstone (null value). A new consumer can rebuild the full current state by reading the compacted topic from the start.

Unlike a traditional queue, consuming does not delete anything. That is what makes replay and many independent consumer groups cheap.

### Use case: Partitions are replicated and survive broker failure

Each partition has one leader and, with replication factor 3, two followers on other brokers (and on other racks or availability zones).

* Followers continuously fetch from the leader. A follower that has caught up within a configured lag time is in the **in-sync replica set (ISR)**; a slow or dead follower is dropped from it.
* The **high watermark** is the highest offset that every ISR member has stored. Consumers can only read up to it, so they never see a message that could vanish in a failover.
* `acks=all` with **`min.insync.replicas = 2`**: a write is accepted only while at least 2 replicas are in sync. With 3 replicas the partition tolerates one broker loss and keeps accepting writes; if two are lost it refuses writes instead of silently reducing durability.
* When a leader fails, the **controller** picks a new leader **from the ISR** and bumps the partition's **leader epoch**. Followers truncate any entries beyond what the new leader has, using the epoch to find the divergence point. The old leader, if it returns, rejoins as a follower; requests carrying an old epoch are rejected (a fencing token, see [leader election](supp:consensus-and-quorums#leader-election)).
* **Unclean leader election** (allowing an out-of-sync replica to become leader) restores availability faster but loses acknowledged messages; Kafka disables it by default. This is the [CAP](#cap-theorem) trade-off made per topic.

Note the design choice: the *data* path uses ISR replication (a leader waits for the current in-sync set, which can shrink), while only the small *metadata* path runs a majority-based consensus protocol.

### Use case: Consumer group reads messages in order

```
Fetch(topic="orders", partition=7, offset=9_812_000, max_bytes=1 MB) → records
CommitOffset(group="billing", topic="orders", partition=7, offset=9_812_250)
```

* Each group has a **group coordinator** (a broker). Consumers join with heartbeats; the coordinator assigns each partition to **exactly one** consumer in the group. Parallelism therefore tops out at the number of partitions; extra consumers sit idle.
* When a consumer joins, leaves or stops heartbeating, the group **rebalances** and partitions move. Incremental (cooperative) rebalancing moves only the partitions that must change owner instead of stopping the whole group.
* Consumers **pull**: they fetch at their own speed, which gives natural [back pressure](#back-pressure). Long-polling fetches (wait until data or a timeout) avoid busy loops.
* Committed offsets are stored durably by the broker in an internal, compacted topic keyed by `(group, topic, partition)`.

The order of *process* and *commit* decides the delivery semantics:

| Consumer does | Semantics | Failure outcome |
|---|---|---|
| Commit, then process | At most once | Crash after commit: message skipped |
| Process, then commit | **At least once** (usual default) | Crash before commit: message processed again |
| Process and store offset in the same transaction as the result, or use idempotent writes | Effectively once | Duplicates are harmless |

Recommend at-least-once delivery plus idempotent consumers, for example by deduplicating on `(topic, partition, offset)` or on a message id ([delivery semantics](supp:distributed-transactions-and-idempotency#delivery-semantics)).

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Log-based message queue: scaled design",
  "nodes": [
    { "id": "svc", "type": "client", "label": "Producer services", "x": 0, "y": 2 },
    { "id": "edge", "type": "client", "label": "Edge collectors", "x": 0, "y": 5 },
    { "id": "ra", "type": "stream", "label": "Brokers zone A", "x": 2, "y": 1 },
    { "id": "rb", "type": "stream", "label": "Brokers zone B", "x": 2, "y": 3 },
    { "id": "rc", "type": "stream", "label": "Brokers zone C", "x": 2, "y": 5 },
    { "id": "ctrl", "type": "service", "label": "Controller Quorum", "x": 4, "y": 7 },
    { "id": "tier", "type": "object-store", "label": "Tiered Storage", "x": 4, "y": 0 },
    { "id": "ga", "type": "worker", "label": "Consumer group A", "x": 5, "y": 2 },
    { "id": "gb", "type": "worker", "label": "Consumer group B", "x": 5, "y": 4 },
    { "id": "sp", "type": "service", "label": "Stream Processor", "x": 7, "y": 3 },
    { "id": "mirror", "type": "service", "label": "Mirror Replicator", "x": 7, "y": 6 },
    { "id": "dr", "type": "stream", "label": "DR Cluster", "x": 9, "y": 6 },
    { "id": "mon", "type": "monitor", "label": "Lag Monitoring", "x": 9, "y": 1 },
    { "id": "lake", "type": "analytics", "label": "Data Lake", "x": 9, "y": 3 }
  ],
  "edges": [
    { "from": "svc", "to": "ra" },
    { "from": "svc", "to": "rb" },
    { "from": "edge", "to": "rc" },
    { "from": "ra", "to": "tier", "label": "old segments" },
    { "from": "ctrl", "to": "rc", "label": "leaders" },
    { "from": "rb", "to": "ga" },
    { "from": "rc", "to": "gb" },
    { "from": "ga", "to": "sp" },
    { "from": "gb", "to": "lake" },
    { "from": "rc", "to": "mirror" },
    { "from": "mirror", "to": "dr", "label": "async" },
    { "from": "ga", "to": "mon", "label": "lag" },
    { "from": "sp", "to": "lake" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Storage dominates.** The estimate showed ~0.9 PB of retained data driving the broker count. With **tiered storage**, brokers keep only the recent segments (say 12 hours) on local disk and upload closed segments to an [object store](supp:blob-and-object-storage); old reads are served from there. Brokers become smaller and faster to replace, because a new broker no longer has to copy days of data. Compression on the producer (often several times smaller for text formats such as JSON) cuts storage and network further.

**Hot partitions.** A key with far more traffic than others (one huge customer) overloads one partition and one consumer. Options: choose a finer key (`customer_id + order_id` when only per-order ordering matters), or split the hot key into sub-keys and accept ordering per sub-key. Monitor bytes-in per partition, not just per broker.

**Consumer lag.** If consumers fall behind they start reading from disk instead of the page cache, which slows everyone on that broker. Alert on lag per group ([observability](supp:observability)), scale consumers up to the partition count, and separate latency-sensitive groups from batch replays (quotas, or a separate cluster for replays).

**Too many partitions.** Each partition costs open files, memory, replication fetches and leader-election work on failover, so per-broker partition counts have practical limits (low thousands is a common guideline). Prefer fewer, larger partitions and do not create a topic per user.

**Adding brokers.** New brokers start empty; partitions must be reassigned to them, which copies data. Throttle reassignment bandwidth so it does not hurt live traffic (tiered storage makes this much cheaper).

**Failure domains.** Spread each partition's replicas across zones (rack awareness) so a zone outage keeps two replicas. Cross-zone replication costs bandwidth; some systems let consumers fetch from a follower in their own zone.

**Large messages.** Keep messages small (≤ 1 MB). Put big payloads in an object store and send a reference ("claim check").

**Multiple regions.** Synchronous cross-region replication would add a wide-area round trip to every write. Instead, run a cluster per region and **mirror** topics asynchronously to a DR cluster or to an aggregate cluster ([multi-region](supp:multi-region-and-disaster-recovery)). Offsets differ between clusters, so failover needs offset translation or timestamp-based seeking; accept a small RPO.

**Exactly-once pipelines.** For read-process-write between topics, producers can use transactions that atomically write output messages and the consumer's offsets; consumers reading with "read committed" skip aborted data. Effects outside the log (a database, an email) still need idempotency.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why pull instead of push?** Pull lets each consumer go at its own pace, batch naturally and replay; push needs per-consumer flow control. The cost is polling, mitigated with long polls.
* **How would you support a delayed message ("deliver in 10 minutes")?** Not natively: use per-delay topics consumed after the delay, or an external scheduler ([job scheduler](supp:problems/job-scheduler)).
* **How do you guarantee global ordering?** Use one partition, giving up parallelism; usually per-key ordering is what the business really needs.
* **What if a consumer keeps failing on one message?** After N retries move it to a dead-letter topic and continue, so one poison message does not block the partition.
* **How is this different from RabbitMQ or SQS?** Those delete acknowledged messages and support per-message routing and redelivery; a log keeps history, supports replay and many readers, and orders per partition ([comparison](supp:event-driven-architecture#log-based-brokers-kafka-and-similar)).
* **What happens if all in-sync replicas are lost?** With unclean election disabled the partition stays unavailable until one returns; enabling it trades durability for availability.

### Common mistakes

* Promising global ordering and unlimited parallelism at the same time.
* Equating `acks=1` with durability, or forgetting `min.insync.replicas`.
* Deleting messages on consumption, which removes replay and multi-group fan-out.
* Committing offsets before processing and then claiming at-least-once.
* Sizing the cluster by throughput only and ignoring retention × replication.
* Running more consumers in a group than partitions and expecting more throughput.

## Source(s) and further reading

* [Apache Kafka documentation: design](https://kafka.apache.org/documentation/#design)
* [The Log: what every software engineer should know about real-time data's unifying abstraction (Jay Kreps)](https://web.archive.org/web/20240105095933/https://engineering.linkedin.com/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying)
* [Raft consensus algorithm](https://raft.github.io/)
* [Event-driven architecture](supp:event-driven-architecture) and [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency)
* [Message queues in the primer](#message-queues)
