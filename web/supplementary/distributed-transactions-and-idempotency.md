# Distributed Transactions, Sagas and Idempotency

The primer warns that joining data across [federated](#federation) databases or [shards](#sharding) is complex, and that Amazon SQS "has the possibility of messages being delivered twice" ([message queues](#message-queues)). Both problems lead to the same question: how do you keep data correct when one business operation spans several databases or services, and when messages and requests may be retried? This lesson covers two-phase commit, sagas, the transactional outbox, delivery semantics and idempotency.

## The problem

Placing an order touches several systems:

1. Reserve the items (inventory service).
2. Charge the card (payment service).
3. Create the shipment (shipping service).

Each has its own database. Without coordination, a crash between steps leaves the system half-updated: money taken but nothing reserved, or stock reserved forever.

## Two-phase commit (2PC)

A **coordinator** drives all participants to the same outcome:

1. **Prepare**: the coordinator asks every participant "can you commit?". A participant that votes *yes* first writes its changes and a "prepared" record durably and keeps its locks; from then on it has promised to commit if told to, even after a crash. It may instead vote *no*.
2. **Commit / abort**: if every vote is yes, the coordinator durably records *commit* (this is the point of no return) and tells everyone to commit; otherwise it tells everyone to abort. The coordinator keeps resending the decision until every participant has acknowledged it.

```text
coordinator ── prepare ──► inventory  (yes, locks held)
            ── prepare ──► payments   (yes, locks held)
            ◄─ votes ────
            ── commit ───► inventory, payments
```

### Disadvantage(s): two-phase commit

* **Blocking**: a participant that voted yes must wait for the decision. If the coordinator crashes at that moment, participants are *in doubt* and keep their locks until it recovers.
* Every transaction pays extra round trips and holds locks longer, which limits throughput.
* All participants must support the protocol (e.g. XA), which rules out most third-party APIs such as payment providers.

2PC is used inside distributed databases where the system controls all participants — Google Spanner runs 2PC across Paxos-replicated groups — but is rarely used between independently owned microservices.

## Sagas

A **saga** splits the operation into a sequence of **local transactions**, each with a **compensating action** that semantically undoes it.

| Step | Action | Compensation |
|---|---|---|
| 1 | Create order (status `PENDING`) | Mark order `CANCELLED` |
| 2 | Reserve inventory | Release inventory |
| 3 | Charge card | Refund card |
| 4 | Create shipment; mark order `CONFIRMED` | — (last step) |

If step 3 fails, the saga runs the compensations for steps 2 and 1 in reverse order.

* **Orchestration**: a central saga coordinator tells each service what to do next. Easy to follow and monitor.
* **Choreography**: each service reacts to events from the previous one (see [event-driven architecture](supp:event-driven-architecture)). Loosely coupled but harder to trace.

### Disadvantage(s): sagas

* **No isolation**: other requests can see intermediate states (an order that is reserved but not yet paid). Countermeasures include explicit pending states ("semantic locks") and re-checking conditions before acting.
* Compensations must always succeed eventually, so they must be retried and idempotent.
* Some actions cannot be undone (an email already sent); order steps so irreversible actions come last.

## The dual-write problem and the transactional outbox

A service often needs to update its database **and** publish an event. Doing both separately is unsafe: the process can crash after the database commit but before publishing, or the publish can succeed and the commit fail.

The **transactional outbox** fixes this: write the business change and an "outbox" row describing the event **in the same local transaction**. A separate relay (or change-data-capture tool reading the database log) publishes outbox rows to the message broker and marks them sent. Publishing may happen more than once, so consumers must be idempotent.

## Delivery semantics

| Semantics | Meaning | How |
|---|---|---|
| At most once | Never duplicated, may be lost | Acknowledge before processing |
| At least once | Never lost, may be duplicated | Acknowledge after processing; retry on failure |
| Effectively once | Each message's effect happens once | At-least-once delivery **plus** idempotent processing or deduplication |

Networks make truly exactly-once *delivery* impossible to guarantee in general; systems that advertise "exactly once" provide exactly-once *effects* within their own boundaries (for example Amazon SQS FIFO queues deduplicate messages sent within a five-minute window, and Kafka offers transactions between its own topics).

## Idempotency

An operation is **idempotent** if performing it many times has the same effect as performing it once. The primer's HTTP verb table marks GET, PUT and DELETE as idempotent and POST as not ([HTTP](#hypertext-transfer-protocol-http)).

Ways to make operations safe to retry:

* **Natural idempotency**: "set balance to 70" instead of "subtract 30"; `PUT /items/456` replacing the whole resource. Repeating the same request is harmless, but a delayed retry can still overwrite a newer change, so pair this with a version check (last bullet).
* **Idempotency keys**: the client sends a unique key (e.g. a UUID) with a request such as "create payment". The server stores the key with the result; a retry with the same key returns the stored result instead of charging twice. Stripe's API works this way.
* **Deduplication tables** for message consumers:

```python
def handle(message):
    with db.transaction():
        inserted = db.execute(
            "INSERT INTO processed_messages (message_id) VALUES (%s) ON CONFLICT DO NOTHING",
            (message.id,),
        )
        if inserted.rowcount == 0:
            return                       # duplicate delivery: effect already applied
        apply_business_change(message)   # in the same transaction as the dedup record
    ack(message)                         # acknowledge only after the commit
```

* **Conditional writes / optimistic concurrency**: update only if the version is unchanged (`UPDATE … WHERE id = ? AND version = ?`), or use compare-and-set in a key-value store.

## Choosing an approach

| Situation | Prefer |
|---|---|
| All data in one database | A normal local ACID transaction — design your boundaries so this is the common case |
| Several shards of one distributed database | The database's own distributed transactions (2PC inside the system) |
| Several services owned by different teams, or external APIs | Saga + outbox + idempotent consumers |
| Analytics, counters, notifications | At-least-once with deduplication; occasional duplicates may be acceptable |

## Source(s) and further reading

* [Sagas (Garcia-Molina & Salem, 1987)](https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf)
* [Pattern: Saga](https://microservices.io/patterns/data/saga.html) and [Pattern: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)
* [Designing robust and predictable APIs with idempotency (Stripe)](https://stripe.com/blog/idempotency)
* [Two-phase commit protocol](https://en.wikipedia.org/wiki/Two-phase_commit_protocol)
* [Exactly-once processing in Amazon SQS FIFO queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues-exactly-once-processing.html)
* [Spanner: Google's globally-distributed database](http://research.google.com/archive/spanner-osdi2012.pdf) — linked from the primer
