# Paper Notes: Kafka

*Kreps, Narkhede and Rao, "Kafka: a Distributed Messaging System for Log Processing", NetDB workshop 2011.* The primer lists Kafka as a pub/sub message queue from LinkedIn in its [real world architectures](#real-world-architectures), while its [message queues](#message-queues) lesson covers traditional brokers. The supplementary lesson [event-driven architecture](supp:event-driven-architecture) explains log-based brokers in general. This note covers the original paper: why LinkedIn built Kafka, the handful of design decisions that made it fast, and what has changed since.

## The problem it solved

Large websites generate a huge volume of **log data**: user activity (page views, clicks, searches, likes) and operational data (service metrics, call stacks, errors). At LinkedIn this data was needed in two very different places:

* **Offline**, in Hadoop and the data warehouse, for reporting and batch analysis ([batch and stream processing](supp:batch-and-stream-processing)).
* **Online**, within seconds, for features such as relevance and ranking, news feed aggregation, ad targeting, abuse detection and monitoring.

Existing tools fit one side only. Traditional enterprise messaging systems (the paper discusses IBM WebSphere MQ and the JMS specification, and benchmarks Kafka against ActiveMQ and RabbitMQ) offered rich delivery guarantees and per-message acknowledgements that were overkill for log data, were not designed for throughput as the main goal, struggled when large backlogs built up, and had weak support for partitioning across machines. Log aggregators built for offline loading (Facebook's Scribe, Yahoo's Data Highway, Cloudera's Flume) mostly pushed data into files for batch use and did not serve real-time consumers well.

Kafka set out to be a single system that combines the throughput of a log aggregator with the subscribe-and-consume interface of a messaging system, for both online and offline consumers.

## Key design ideas

* **Topics, partitions, brokers.** A **topic** is a stream of messages of one type. It is divided into **partitions**, which are spread over a cluster of **brokers**. Producers publish to a topic (choosing a partition randomly or by a partitioning key); consumers subscribe and pull.
* **The partition is a log.** Each partition is an append-only log stored as a set of **segment files** of roughly equal size (the paper's example is 1 GB). The broker appends new messages to the last segment and flushes to disk after a configurable number of messages or amount of time; messages become visible to consumers only after they are flushed.
* **Messages are addressed by offset.** There are no message ids and no per-message index. A message's id is its **logical offset** in the log. The broker keeps an in-memory sorted list of the first offset of each segment file, so locating any offset is a quick search plus a sequential read.
* **Pull, in batches.** Consumers send a pull request with a starting offset and a maximum number of bytes, receive a chunk of messages (often hundreds of kilobytes), and compute the next offset themselves. Producers also send batches. Pulling lets each consumer go at its own pace and makes it easy to rewind.
* **Lean on the operating system.** Kafka does **not cache messages in its own process memory**. It relies on the OS **page cache**, which avoids double buffering and keeps the cache warm across broker restarts. Since producers write and consumers usually read sequentially, just behind each other, this works very well. To send data, it uses the Linux `sendfile` system call, which moves bytes from the file to the network socket inside the kernel (**zero-copy**), avoiding copies through user space.
* **Stateless brokers.** The broker does **not track what each consumer has read**. Consumers keep their own position. This removes per-message acknowledgement state from the broker, but raises the question of when to delete data. Kafka's answer is a **time-based retention policy** (for example, keep messages for 7 days) regardless of whether they were consumed. A consumer can therefore **rewind** and re-read old data, for example after fixing a bug in its processing logic, which is a key difference from traditional queues.

## Architecture

```diagram
{
  "title": "Kafka as described in the 2011 paper",
  "nodes": [
    { "id": "web", "type": "web", "label": "Front-end services", "x": 0, "y": 2 },
    { "id": "prod", "type": "service", "label": "Producer client", "x": 2, "y": 2 },
    { "id": "b1", "type": "stream", "label": "Broker 1 (P0, P2)", "x": 4, "y": 1 },
    { "id": "b2", "type": "stream", "label": "Broker 2 (P1, P3)", "x": 4, "y": 3 },
    { "id": "zk", "type": "service", "label": "ZooKeeper registries", "x": 6, "y": 0 },
    { "id": "rt1", "type": "worker", "label": "Real-time consumer A", "x": 6, "y": 2 },
    { "id": "rt2", "type": "worker", "label": "Real-time consumer B", "x": 6, "y": 4 },
    { "id": "hadoop", "type": "analytics", "label": "Hadoop / warehouse", "x": 8, "y": 3 }
  ],
  "edges": [
    { "from": "web", "to": "prod", "label": "log events" },
    { "from": "prod", "to": "b1", "label": "batched append" },
    { "from": "prod", "to": "b2", "label": "batched append" },
    { "from": "b1", "to": "rt1", "label": "pull by offset" },
    { "from": "b2", "to": "rt2", "label": "pull by offset" },
    { "from": "rt1", "to": "zk", "label": "offsets, owners" },
    { "from": "b2", "to": "hadoop", "label": "batch load" }
  ]
}
```

### Distributed coordination

* **Consumer groups.** A topic can have several **consumer groups**. Every group receives **every message**; within a group, each message is delivered to only **one** consumer. This gives both pub/sub (many groups) and work sharing (many consumers per group) with one mechanism.
* **One consumer per partition per group.** The partition is the unit of parallelism: at any time, all messages of a partition are consumed by exactly one consumer in a group. That avoids locking and per-message coordination, and a group can have at most as many active consumers as there are partitions, so topics are over-partitioned.
* **No central master.** Kafka used **ZooKeeper** for coordination: detecting brokers and consumers joining and leaving, triggering a **rebalance** of partitions among consumers when that happens, and storing which consumer owns which partition (*ownership registry*) and each group's last consumed **offset** per partition (*offset registry*). Rebalancing is deterministic: each consumer computes the same assignment from the sorted lists of partitions and consumers.

### Deployment at LinkedIn

The paper describes a Kafka cluster in each data center that runs user-facing services, colocated with the front ends that produce events, plus a cluster in a separate analysis data center that **mirrors** the live clusters and feeds Hadoop and the warehouse. An auditing system counted messages per topic over time windows at each stage to check that no data was lost along the pipeline.

## Consistency, ordering and delivery guarantees

* **At-least-once delivery.** Normally each message is delivered once per group. If a consumer crashes without recording its latest offset, its replacement re-reads from the last committed offset, producing duplicates. Applications that care must deduplicate, for example using the offset or a unique key ([distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).
* **Ordering per partition only.** Messages from one partition reach a consumer in order; there is no ordering across partitions. Messages that must stay in order should share a partition key.
* **Integrity.** Each message carries a CRC so corrupted data can be detected.
* **No replication yet.** In the 2011 design, if a broker went down, its unconsumed messages were unavailable until it came back, and a lost disk lost them permanently. The paper lists built-in replication as future work.

## What to borrow in interviews

* **The log as the core abstraction**: an append-only, partitioned, replayable log decouples producers from any number of consumers that read at their own pace ([event-driven architecture](supp:event-driven-architecture)).
* **Sequential I/O, batching, page cache and zero-copy** explain why a log-based broker reaches very high throughput on ordinary disks.
* **Partition count = maximum consumer parallelism**: size the partition count from the target throughput divided by what one consumer can process, plus headroom for growth.
* **Consumers own their offsets**: makes replay, backfills and new consumers cheap; delivery becomes at-least-once, so consumers must be idempotent.
* **Retention by time, not by acknowledgement**: slow consumers do not slow down the broker, but a consumer that falls behind by more than the retention period loses data, so monitor consumer lag ([back pressure](#back-pressure), [observability](supp:observability)).

## Limitations and criticisms

* **No durability against broker loss** in the original design. Replication arrived in Kafka 0.8 (each partition has a leader and followers, with an *in-sync replica* set), which changed the availability story considerably.
* **At-least-once only** at the time. Later versions added idempotent producers and transactions that give exactly-once effects between Kafka topics, though end-to-end exactly-once still requires idempotent or transactional sinks.
* **ZooKeeper dependency** made operations heavier and limited metadata scalability. Kafka later stored consumer offsets in an internal Kafka topic and replaced ZooKeeper with a built-in Raft-based controller quorum (KRaft); since Kafka 4.0, ZooKeeper is no longer supported at all.
* **Rebalances** pause consumption for the whole group; slow or flapping consumers can cause frequent stop-the-world reassignments (later improved by incremental rebalancing protocols).
* **Ordering only within a partition** and a partition count that is awkward to change later (adding partitions changes which partition a key maps to).
* Kafka is a poor fit for per-message routing, priorities, delays and per-message acknowledgement, where traditional brokers such as RabbitMQ or SQS remain simpler ([message queues](#message-queues)).

## How it relates to other topics

* [Asynchronism](#asynchronism) and [message queues](#message-queues) in the primer; Kafka is the log-based alternative to job queues.
* [Event-driven architecture](supp:event-driven-architecture) for consumer groups, event sourcing and CQRS built on top of logs.
* [Batch and stream processing](supp:batch-and-stream-processing): Kafka feeds both Hadoop-style batch jobs and stream processors, which enables the Kappa architecture.
* Its storage layout is a cousin of the commit logs in [Bigtable](supp:papers/3-bigtable) and [Cassandra](supp:papers/5-cassandra): sequential appends, immutable segments, time-based cleanup.

## Source(s) and further reading

* [Kafka: a Distributed Messaging System for Log Processing (Kreps, Narkhede and Rao, NetDB 2011)](https://www.microsoft.com/en-us/research/wp-content/uploads/2017/09/Kafka.pdf)
* [Apache Kafka documentation (design section)](https://kafka.apache.org/documentation/)
* [The Log: What every software engineer should know about real-time data's unifying abstraction (Jay Kreps)](https://web.archive.org/web/20240105095933/https://engineering.linkedin.com/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying)
* [Kafka talk](http://www.slideshare.net/mumrah/kafka-talk-tri-hug) — linked from the primer
