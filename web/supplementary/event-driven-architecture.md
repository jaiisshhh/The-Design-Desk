# Event-Driven Architecture: Pub/Sub, Logs, Event Sourcing and CQRS

The primer's [message queues](#message-queues) lesson covers the job-queue workflow — publish a job, a worker processes it — and names Redis, RabbitMQ and Amazon SQS. Kafka appears only in its [real world architectures](#real-world-architectures) list. This lesson covers the wider family of event-driven designs: publish/subscribe, log-based brokers, event sourcing and CQRS.

## Commands, events and topics

* A **command** asks a specific service to do something ("charge this card"). It has one intended receiver and may be rejected.
* An **event** states that something already happened ("order placed"). The producer does not know or care who listens.

Two delivery models:

* **Point-to-point (work queue)**: each message goes to **one** of the competing consumers. Good for distributing tasks (the primer's [task queues](#task-queues)).
* **Publish/subscribe**: each message goes to **every subscriber** (or every subscriber *group*). Good for letting many services react to the same event without the producer calling each one.

The Twitter solution's **Fan Out Service** is a pub/sub problem: one tweet must reach every follower's home timeline ([Twitter timeline](primer:solutions/system_design/twitter/README.md)).

## Log-based brokers (Kafka and similar)

Traditional brokers such as RabbitMQ delete a message once it has been acknowledged. A **log-based broker** instead appends events to a durable, ordered log and keeps them for a retention period.

```text
topic "orders", partition 0:  [0] [1] [2] [3] [4] [5] ...   ◄── producers append
                                           ▲          ▲
                     consumer group "billing" offset   consumer group "analytics" offset
```

* A **topic** is split into **partitions**. Order is guaranteed **within** a partition, not across partitions, so events that must stay in order (all events of one order) share a **partition key**.
* Each **consumer group** tracks its own position (**offset**) and gets every event; within a group, each partition is read by at most one consumer, so a group's maximum parallelism equals the number of partitions (extra consumers sit idle). Kafka 4.2's share groups relax this for queue-style work, at the cost of per-partition ordering.
* Because events are retained, a new service can **replay** history, and a bug fix can be followed by reprocessing.
* Partitions are replicated across brokers for durability.

| | Traditional broker (e.g. RabbitMQ, SQS) | Log-based broker (e.g. Kafka) |
|---|---|---|
| After consumption | Message removed | Message retained until retention expires |
| Ordering | Per queue, weakened by redelivery and parallel consumers | Per partition |
| Replay | No | Yes, by resetting offsets |
| Routing | Richer options: routing rules (RabbitMQ exchanges), priorities, per-message delays | Simple: topic + partition |
| Best for | Task distribution, request/reply, per-message retries | Event streams, high throughput, multiple independent readers |

## Four patterns often called "event-driven"

Martin Fowler distinguishes:

1. **Event notification**: the event only says "something changed"; interested services call back for details. Simple, but adds calls.
2. **Event-carried state transfer**: the event contains the data consumers need, so they keep their own copy and never call back. More decoupled; data is duplicated.
3. **Event sourcing**: the events themselves are the source of truth.
4. **CQRS**: separate models for writing and reading.

### Event sourcing

Instead of storing the current state and overwriting it, store the **sequence of events** that led to it. Current state is a fold over the events.

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class Event:
    kind: str        # "Opened", "Deposited" or "Withdrawn"
    amount: int = 0


def apply(balance, event):
    if event.kind == "Opened":
        return 0
    if event.kind == "Deposited":
        return balance + event.amount
    if event.kind == "Withdrawn":
        return balance - event.amount
    raise ValueError(f"unknown event {event.kind}")


def current_balance(events):
    balance = None
    for event in events:          # state is a left fold over the event log
        balance = apply(balance, event)
    return balance


history = [Event("Opened"), Event("Deposited", 100), Event("Withdrawn", 30)]
assert current_balance(history) == 70
```

* **Benefits**: complete audit trail, ability to rebuild state or build new views from history, natural fit with streams.
* **Costs**: rebuilding state from many events is slow (periodic **snapshots** help); event schemas must evolve without breaking old events; correcting mistakes means appending compensating events, not editing history.

### CQRS (Command Query Responsibility Segregation)

Use one model for **writes** (validating commands, enforcing invariants) and one or more **read models** (projections) optimized for queries — for example a denormalized search index and a per-user timeline built from the same events. This is the [denormalization](#denormalization) idea applied across services.

The read models are updated asynchronously, so they are **eventually consistent**; a user may not see their own change immediately unless you add read-your-writes handling (see [consistency models](supp:consistency-models-and-pacelc)).

## Making event flows reliable

* Most brokers deliver **at least once**: a consumer that crashes after processing but before acknowledging (or committing its offset) sees the message again. Treat duplicates as normal.
* Publish events with the **transactional outbox** and make consumers **idempotent** ([distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)).
* Send messages that keep failing to a **dead-letter queue** after a few retries, so one "poison" message cannot block a queue or partition. SQS and RabbitMQ support this natively; with Kafka the consumer usually publishes the failed event to a separate dead-letter topic itself.
* Use a **schema registry** and compatible schema evolution (Avro or Protobuf — the serialization formats the primer mentions under [RPC](#remote-procedure-call-rpc)).
* Propagate trace ids through events so asynchronous flows can be followed ([observability](supp:observability)).

### Disadvantage(s): event-driven architecture

* Eventual consistency between services and read models.
* Harder to reason about and debug: the flow of a request is no longer visible in one call stack.
* Ordering, duplicates, retries and schema changes all need explicit handling.
* The broker becomes critical infrastructure that must be operated and capacity-planned.

## Source(s) and further reading

* [The Log: What every software engineer should know about real-time data's unifying abstraction (Jay Kreps)](https://web.archive.org/web/20240105095933/https://engineering.linkedin.com/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying)
* [Apache Kafka documentation](https://kafka.apache.org/documentation/)
* [Kafka talk](http://www.slideshare.net/mumrah/kafka-talk-tri-hug) — linked from the primer
* [What do you mean by "Event-Driven"? (Martin Fowler)](https://martinfowler.com/articles/201701-event-driven.html)
* [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html) and [CQRS](https://martinfowler.com/bliki/CQRS.html) (Martin Fowler)
