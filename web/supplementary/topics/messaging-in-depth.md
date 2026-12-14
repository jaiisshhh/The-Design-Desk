# Message Queues, Pub/Sub and Change Data Capture

The primer's [message queues](#message-queues) section describes the basic job workflow and names Redis, RabbitMQ and Amazon SQS, and its [back pressure](#back-pressure) section explains why queues must be bounded. [Event-driven architecture](supp:event-driven-architecture) introduces pub/sub, log-based brokers, event sourcing and CQRS, and [distributed transactions and idempotency](supp:distributed-transactions-and-idempotency) covers the outbox, delivery-semantics definitions and idempotent consumers. This lesson goes one level deeper into how brokers behave: acknowledgements and redelivery, where duplicates come from, retries and dead-letter queues, ordering and consumer groups, retention and replay, and change data capture (CDC).

## Two delivery models, one broker

A **broker** sits between producers and consumers: it stores messages durably, tracks what each consumer has processed, and redelivers what was not acknowledged. Producers and consumers therefore need not be up at the same time, know each other's addresses, or run at the same speed.

* **Point-to-point (queue):** each message goes to **one** of several competing consumers; more consumers means more throughput.
* **Publish/subscribe (topic):** each message goes to **every subscription**; a new subscriber is a new, independent use of the same data.

Real systems combine them: a topic fans out to subscriptions, and each subscription is a queue shared by competing workers. A subscription is a **consumer group** in Kafka, an SQS queue subscribed to an SNS topic in AWS, and a queue bound to an exchange in RabbitMQ.

## Log-based vs queue brokers in more depth

[Event-driven architecture](supp:event-driven-architecture#log-based-brokers-kafka-and-similar) compares the two families at a high level; this table shows what the difference means in operation.

| | Queue broker (RabbitMQ, SQS) | Log broker (Kafka, also Pulsar, Kinesis) |
|---|---|---|
| Storage model | Messages are removed once acknowledged | Append-only partitions; messages are removed by retention time or size |
| Consumer position | The broker tracks each message's state (ready, in flight, acked) | Each group stores an **offset** per partition; everything before it counts as done |
| Acknowledgement granularity | Per message | Per partition position: committing offset 500 acknowledges everything before it |
| Retrying one failed message | Native: negative-ack it, or let it time out | No per-message retry in classic consumer groups (republish it elsewhere or stop); share groups (Kafka 4.2+) add per-record acks and redelivery |
| Scaling consumers | Add consumers freely | Classic consumer groups: at most one consumer per partition, so partitions cap parallelism. Share groups (Kafka 4.2+) let many consumers share a partition but drop ordering |
| Ordering | RabbitMQ: FIFO per queue, but parallel consumers and redelivery reorder. SQS standard: best-effort only; SQS FIFO: strict per message group | Strict per partition |
| Delivery to consumer | RabbitMQ pushes (limited by prefetch); SQS consumers poll | Consumers pull |
| Replay | No (once acked, gone) | Yes: reset the offset |
| Extra features | Routing keys, priorities, per-message delays, TTLs | Log compaction, very high sequential throughput, stream processing |

Rule of thumb: use a **queue broker for tasks** (send this email, resize this image) that are independent and retried individually; use a **log broker for event streams** that several systems read, that must stay ordered per key, or that you may replay. Since Kafka 4.2, *share groups* also give Kafka queue-style consumption (per-record acks, redelivery, more consumers than partitions) at the cost of per-partition ordering.

## Acknowledgements and redelivery

A broker can promise "nothing is lost" only if it knows when a consumer has **finished**. It hands a message out and marks it **in flight**; the consumer processes it and **acknowledges** it, and the broker deletes it (or advances the offset). If no acknowledgement arrives (crash, hang, lost connection), the message becomes available again. How each broker notices:

* **SQS: visibility timeout.** A received message is hidden from other consumers for a period (30 seconds by default, up to 12 hours) and reappears unless deleted. A consumer that needs longer must extend the timeout as it works, or the message is processed twice in parallel.
* **RabbitMQ: channel acknowledgements.** Unacknowledged messages are requeued when the consumer's channel or connection closes. A **prefetch** limit caps unacknowledged messages per consumer, RabbitMQ's consumer-side back pressure.
* **Kafka: offset commits.** The consumer commits the offset it has processed up to. After a crash or **rebalance** (partitions moved between group members), the new owner resumes from the last committed offset.

## Delivery semantics: where duplicates and losses come from

At-most-once, at-least-once and effectively-once are defined in the [delivery semantics table](supp:distributed-transactions-and-idempotency#delivery-semantics). In practice you need to know every place a message can be duplicated or lost.

**On the producer side**

* The broker stores a message but the acknowledgement is lost; the producer retries and the broker has **two copies**. Kafka's idempotent producer (the default since 3.0.1/3.2, unless conflicting settings such as `acks=1` turn it off) drops these using a producer id and per-partition sequence numbers. It only covers the client's own retries within one producer session, so an application-level resend or a producer restart can still duplicate; SQS FIFO queues deduplicate by id within five minutes.
* The producer does not retry, or the broker acknowledges before the data is replicated, and the message is **lost**. In Kafka, `acks=all` with `min.insync.replicas` of 2 or more acknowledges a write only once several replicas have it.

**On the consumer side**

* **Acknowledge, then process (at most once):** a crash after the ack loses the message.
* **Process, then acknowledge (at least once):** a crash after processing but before the ack causes redelivery and a **duplicate**.
* A visibility timeout that expires while the first consumer is still working causes **concurrent duplicates**.
* A Kafka rebalance in the middle of a batch causes the uncommitted part of the batch to be processed again by the new owner.
* Replaying from an old offset, or redriving a dead-letter queue, causes **intentional duplicates**.

None of these can be removed completely, so the practical target is **effectively once**: at-least-once delivery plus an idempotent consumer (a deduplication table, an upsert, a conditional write). Kafka transactions give exactly-once results only for read-process-write pipelines inside Kafka; side effects outside it, such as charging a card, still need idempotency at the receiver.

## Retries, backoff, dead-letter queues and poison messages

Failures come in two kinds that need opposite treatment:

* **Transient** failures (timeout, throttling, deadlock) usually succeed later. Retry with **exponential backoff and jitter** so retries do not hammer a struggling dependency ([resilience patterns](supp:resilience-patterns#retries-with-exponential-backoff-and-jitter)).
* **Permanent** failures (malformed payload, unknown schema version, a bug this input triggers) fail every time. Such a **poison message**, retried forever, wastes capacity and, in an ordered log, blocks the partition behind it.

A **dead-letter queue (DLQ)** separates the two: after N failed attempts the message is moved aside so the main flow continues, and an alert tells a human to look.

| Broker | How retries and DLQs work |
|---|---|
| SQS | A redrive policy moves a message to a DLQ after `maxReceiveCount` receives. Delay is controlled with the visibility timeout. Messages can later be redriven back to the source queue. |
| RabbitMQ | A rejected (or expired) message goes to a configured **dead-letter exchange**. Delayed retries are often built from a queue with a message TTL whose dead-letter target is the main queue. |
| Kafka | Nothing built into the plain consumer (Kafka Connect sinks and, since 4.2, Kafka Streams offer a DLQ topic). The consumer catches the failure, publishes the event to a **retry topic** (often several, with growing delays, e.g. 1 minute and then 10 minutes) and finally to a DLQ topic, then commits the original offset and moves on. |

Two cautions:

* A retry topic **breaks per-key ordering**: later events for the key are processed before the retried one. If order matters, stop the partition and alert, or park the key's later events until the failure is resolved.
* An unwatched DLQ is a slow way to lose data. Alert on its depth, keep the payload and error, and build a redrive tool (redrive creates duplicates, so consumers must be idempotent).

## Ordering, partitions and consumer groups

One queue with one consumer is strictly ordered but does not scale. Brokers split data into **partitions** (Kafka partitions, Kinesis shards, SQS FIFO message groups) and promise order only **within** one.

* The producer picks a **partition key**; Kafka hashes it by default, so every event for `order-123` lands in one partition, in order. Key by the entity whose events must stay ordered: order, account, conversation.
* A **consumer group** gives each partition to exactly one member at a time. Twelve partitions allow twelve parallel consumers; a thirteenth sits idle. Size partitions for peak parallelism.
* **Adding partitions later** changes `hash(key) mod partitions` for many keys, so a key's new events can land elsewhere while its old ones are unread. Over-provision up front.
* **Hot partitions** come from skewed keys (one huge customer); more partitions do not help (see [partitioning](supp:topics/partitioning-in-depth)). Split the key (`customer-9:shard-3`) if its ordering can be relaxed.
* Processing one partition on many threads loses ordering again. Parallelise **across keys**, never within one.

### Consumer lag

**Lag** is how far a group is behind: per partition, the latest offset minus the committed offset. It is a stream consumer's most important health metric ([observability](supp:observability)).

Lag in messages converts to lag in time: a new message waits roughly backlog ÷ processing rate. If the group is just keeping up at 10,000 messages per second (steady state, where [Little's law](https://en.wikipedia.org/wiki/Little%27s_law) L = λW applies), a backlog of 600,000 means about 600,000 / 10,000 = 60 seconds of delay. Catching up needs spare capacity: if the group processes 2,000 messages per second more than arrive, clearing the backlog takes 600,000 / 2,000 = 300 seconds (5 minutes). If it processes fewer than arrive, lag grows without limit. And if lag ever exceeds the retention period, the oldest unread messages are deleted before they are read: silent data loss. Alert on both lag and how fast it is growing.

## Fan-out, retention and replay

```diagram
{
  "title": "Fan-out from a log broker with CDC and a DLQ",
  "nodes": [
    { "id": "svc", "type": "service", "label": "Order service", "x": 0, "y": 3 },
    { "id": "db", "type": "sql", "label": "Orders DB + outbox", "x": 2, "y": 3 },
    { "id": "cdc", "type": "worker", "label": "CDC connector", "x": 3, "y": 1 },
    { "id": "topic", "type": "stream", "label": "orders topic (12 p.)", "x": 5, "y": 3 },
    { "id": "billing", "type": "worker", "label": "Billing group", "x": 7, "y": 1 },
    { "id": "search", "type": "worker", "label": "Search indexer group", "x": 7, "y": 3 },
    { "id": "index", "type": "search", "label": "Search index", "x": 9, "y": 3 },
    { "id": "analytics", "type": "analytics", "label": "Analytics group", "x": 7, "y": 5 },
    { "id": "retry", "type": "queue", "label": "Retry topic", "x": 8, "y": 0 },
    { "id": "dlq", "type": "queue", "label": "Dead-letter topic", "x": 9, "y": 1 }
  ],
  "edges": [
    { "from": "svc", "to": "db", "label": "1 transaction" },
    { "from": "db", "to": "cdc", "label": "WAL / binlog" },
    { "from": "cdc", "to": "topic", "label": "key = order id" },
    { "from": "topic", "to": "billing" },
    { "from": "topic", "to": "search" },
    { "from": "topic", "to": "analytics" },
    { "from": "search", "to": "index" },
    { "from": "billing", "to": "retry", "label": "transient error" },
    { "from": "billing", "to": "dlq", "label": "N failures" }
  ]
}
```

**Fan-out patterns**

* **Topic + one subscription per consumer type** (the diagram): each group reads at its own pace, so slow analytics never delays billing.
* **SNS → several SQS queues:** each message is copied into one queue per subscriber, combining fan-out with per-message retries and DLQs.
* **RabbitMQ exchanges:** *fanout* copies to every bound queue; *direct* and *topic* exchanges route by key or pattern.
* **Fan-out on write vs on read:** pushing one event into many per-user inboxes is fan-out on write, as in the primer's [Twitter timeline](primer:solutions/system_design/twitter/README.md); for accounts with huge followings, merging at read time is often cheaper.

**Retention and replay**

* Kafka keeps data by **time or size** (`retention.ms`, `retention.bytes`) whether or not it was read, so consumers can be offline for hours and catch up.
* **Log compaction** keeps at least the latest value per key instead of all history, so a compacted topic is a durable table of current state that new consumers load from the start; a null value (a "tombstone") deletes a key.
* **Replay** resets a group's offset to an earlier position or timestamp, to rebuild a search index, reprocess after a bug fix, or bootstrap a new service. It produces duplicates and old events in bulk, so consumers must be idempotent and suppress side effects (emails, payments) during rebuilds.
* Queue brokers keep only unprocessed messages, and briefly: SQS retains them 4 days by default, 14 at most.

## Change data capture

Most important events start as **database writes**. CDC turns committed changes into a stream of events (insert, update, delete, with before and after values), so caches, search indexes, warehouses and other services can follow along without the application publishing anything.

| Approach | How it works | Pros | Cons |
|---|---|---|---|
| **Log-based** | Read the database's replication log: MySQL binlog, PostgreSQL logical decoding of the WAL, MongoDB change streams. Debezium is a common open-source connector. | Captures every committed change, including deletes, in commit order; little load on the database; no application changes | Depends on database-specific log formats and permissions; the log must be retained until read (an idle PostgreSQL replication slot keeps WAL on disk indefinitely by default; PostgreSQL 13+ can cap this with `max_slot_wal_keep_size`, at the price of invalidating the slot and re-snapshotting); schema changes need care |
| **Trigger-based** | Database triggers write each change into a change table, which is then read and published | Works on databases without an accessible log; can record exactly the columns you want | Adds a write to every transaction; triggers are easy to forget during migrations; the change table must be drained and cleaned |
| **Polling (query-based)** | Periodically run `SELECT … WHERE updated_at > :last_seen` | Simple, needs only read access | Misses hard deletes; misses intermediate updates between polls; needs an indexed `updated_at` on every table; rows committed late with an earlier timestamp can be skipped; adds query load and latency |

Log-based CDC is usually preferred. Connectors typically start with a **snapshot** of existing rows and then switch to streaming the log from the snapshot's position, so a new consumer receives the full current state followed by every change.

### CDC and the outbox

Publishing raw table changes exposes your internal schema to every consumer: rename a column and you break other teams. The **transactional outbox** ([explained here](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox)) fixes this: the service writes a deliberately designed event to an outbox table in the same transaction as the business change, and log-based CDC on **only the outbox table** is the relay that publishes it. The result is atomic, ordered, free of polling and decoupled from internal tables; Debezium ships an "outbox event router" for this. Delivery is still at least once, so consumers deduplicate by event id.

CDC also drives the cache invalidation in [distributed caching](supp:topics/distributed-caching#cdc-driven-invalidation).

## Backpressure

A queue absorbs bursts, not a sustained gap between arrival and processing rates. The primer's [back pressure](#back-pressure) section bounds the queue and returns HTTP 503. In broker terms:

* **Bound work in flight:** RabbitMQ prefetch, messages per SQS receive, Kafka `max.poll.records`.
* **Pull-based consumers** (Kafka, SQS) slow down naturally; a slow consumer shows up as **lag**, not broker memory pressure. Push delivery needs explicit flow control.
* **Bound the queue:** RabbitMQ length limits (by default drop the oldest messages; `reject-publish` refuses new ones), Kafka producer quotas. Rejecting at the edge beats accepting work you will process an hour late.
* **Scale consumers on lag or depth**, up to the partition count, and shed or defer low-priority work ([load shedding](supp:resilience-patterns#load-shedding-and-graceful-degradation)).

### Disadvantage(s): message queues and pub/sub

* Every consumer must handle duplicates, redelivery and (for retried messages) out-of-order arrival.
* End-to-end latency and failures become harder to see; you need lag metrics, DLQ alerts and trace ids carried through messages.
* Partition counts and keys are hard to change after launch.
* The broker is critical, stateful infrastructure with its own capacity planning, replication and upgrades.
* CDC couples consumers to the database's log and, unless you use an outbox, to its schema.

## In an interview

* Say which model you need and why: "a work queue for thumbnail jobs, so SQS with a DLQ", or "a log, because billing, search and analytics all read order events and we may need replay, so Kafka keyed by order id".
* State the delivery guarantee and make the consumer idempotent in the same breath.
* Choose the partition key from the ordering requirement, and size partitions for peak consumer parallelism.
* Mention the operational signals: consumer lag, DLQ depth, and retention long enough to survive a weekend outage.
* When a design has "update the database and also notify X", reach for the outbox with CDC instead of a dual write.

## Source(s) and further reading

* [Apache Kafka documentation](https://kafka.apache.org/documentation/): producers, consumer groups, delivery semantics, log compaction
* [Amazon SQS visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html) and [dead-letter queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html)
* [RabbitMQ: consumer acknowledgements and publisher confirms](https://www.rabbitmq.com/docs/confirms) and [dead letter exchanges](https://www.rabbitmq.com/docs/dlx)
* [Debezium documentation](https://debezium.io/documentation/)
* [Turning the database inside-out (Martin Kleppmann)](https://martin.kleppmann.com/2015/03/04/turning-the-database-inside-out.html)
* [Paper notes: Kafka](supp:papers/6-kafka)
* [Applying back pressure when overloaded](http://mechanical-sympathy.blogspot.com/2012/05/apply-back-pressure-when-overloaded.html) (linked from the primer)
* [AlgoMaster: Pub/Sub](https://algomaster.io/learn/system-design/pub-sub)
* [AlgoMaster: Message Queues](https://algomaster.io/learn/system-design/message-queues)
* [AlgoMaster: Message Brokers](https://algomaster.io/learn/system-design/message-brokers)
* [AlgoMaster: Change Data Capture (CDC)](https://algomaster.io/learn/system-design/change-data-capture-cdc)
