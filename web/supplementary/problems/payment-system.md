# Design a Payment System

*A marketplace lets buyers pay for orders and later pays the money out to sellers, minus a platform fee. We will not build a card network: card data is handled by an external payment service provider (PSP) such as Stripe, Adyen or Braintree. Our job is everything around it: accepting a payment exactly once even when clients, networks and the PSP misbehave, recording every movement of money in a ledger that always balances, paying sellers, and proving every night that our books agree with the PSP's. Throughput is modest; correctness is the whole problem.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Buyer** pays for an order with a card; the charge happens **at most once** even if the request is retried
* **Service** integrates with an external **PSP** and handles synchronous responses, timeouts and asynchronous webhooks
* **Service** records every money movement in an append-only **double-entry ledger**
* **Service** pays out each seller's balance on a schedule
* **Buyer** or **merchant** sees the status and history of a payment; **merchant** can issue a refund
* **Service** reconciles its ledger with the PSP's settlement reports every day
* **Service** is highly available and never loses an acknowledged payment

#### Out of scope

* Building an acquirer or card network connection, and storing raw card numbers (the PSP tokenizes cards)
* Fraud and risk models (we call a risk service as a black box)
* Currency conversion, tax and invoicing
* Subscriptions and saved-payment-method management

### Constraints and assumptions

#### State assumptions

* 10 million payments per day, average order value $50
* Traffic is spiky: flash sales and holidays reach **10×** the average
* Each payment generates about 1–2 webhooks from the PSP and about 5 status reads
* A PSP call takes 300 ms to several seconds; the PSP is occasionally slow or unavailable
* Payment and ledger records must be kept for years for audit (assume 7)
* Correctness beats latency: a duplicated or lost charge is far worse than a slow one
* Ledger entries are never updated or deleted; mistakes are fixed with new, reversing entries

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Payment writes
    * 10,000,000 payments / 86,400 s per day ≈ **116 payments per second** on average
    * Peak at 10× ≈ **1,160 payments per second**
* Webhooks: 116 × ~2 ≈ **230 per second** on average, ~2,300 at peak
* Status reads: 10 million × 5 = 50 million per day ≈ **580 reads per second**
* Payment records: ~1 KB each × 10 million = **10 GB per day** ≈ 3.65 TB per year
* Ledger postings: about 6 per payment over its life (3 at capture, 3 at settlement), ~150 bytes each
    * 6 × 150 B × 10 million = 9 GB per day ≈ 3.3 TB per year
* Total ≈ 7 TB per year, **≈ 49 TB over 7 years** (before indexes and replicas)
* Money volume: 10 million × $50 = **$500 million per day**, which is why every number is stored as an integer amount of the currency's minor unit (cents), never as a float

Handy conversion guide:

* 86,400 seconds per day; about 2.5 million seconds per month
* 1 request per second ≈ 2.5 million requests per month

The write rate is something a single well-tuned relational database can handle. The design pressure comes from **failure handling**, not from volume.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Payment system: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Buyer / Checkout", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "api", "type": "service", "label": "Payment Service", "x": 2, "y": 3 },
    { "id": "paydb", "type": "sql", "label": "Payments DB", "x": 4, "y": 1 },
    { "id": "queue", "type": "queue", "label": "Payment Events", "x": 4, "y": 3 },
    { "id": "psp", "type": "external", "label": "PSP", "x": 4, "y": 5 },
    { "id": "webhook", "type": "service", "label": "Webhook Handler", "x": 6, "y": 5 },
    { "id": "ledger", "type": "service", "label": "Ledger Service", "x": 6, "y": 3 },
    { "id": "ledgerdb", "type": "sql", "label": "Ledger DB", "x": 8, "y": 3 },
    { "id": "settle", "type": "object-store", "label": "Settlement Files", "x": 6, "y": 1 },
    { "id": "recon", "type": "worker", "label": "Reconciliation Job", "x": 8, "y": 1 },
    { "id": "payout", "type": "scheduler", "label": "Payout Scheduler", "x": 8, "y": 5 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api", "label": "HTTPS" },
    { "from": "api", "to": "paydb", "label": "intent + outbox" },
    { "from": "api", "to": "psp", "label": "charge" },
    { "from": "psp", "to": "webhook", "label": "webhooks" },
    { "from": "webhook", "to": "paydb", "label": "status update" },
    { "from": "paydb", "to": "queue", "label": "outbox relay" },
    { "from": "queue", "to": "ledger", "label": "events" },
    { "from": "ledger", "to": "ledgerdb", "label": "postings" },
    { "from": "psp", "to": "settle", "label": "daily report" },
    { "from": "settle", "to": "recon" },
    { "from": "ledgerdb", "to": "recon" },
    { "from": "ledgerdb", "to": "payout", "label": "balances" },
    { "from": "payout", "to": "psp", "label": "transfers" }
  ]
}
```

* The **Payment Service** creates a *payment intent*, stores it in the **Payments DB** keyed by the client's idempotency key, and calls the **PSP**.
* The browser or app sends card details **directly to the PSP** (hosted payment page or client-side tokenization) and gives us only a token. Raw card numbers never reach our servers, which greatly reduces our PCI DSS scope (the checkout page that embeds the PSP's form is still in scope, but the backend is not storing or processing card data).
* The **PSP** reports the final result synchronously and/or later through **webhooks**, which the **Webhook Handler** verifies and applies.
* Every status change also writes an **outbox** row in the same transaction. A relay publishes it to **Payment Events**; the **Ledger Service**, order service and notifications consume it.
* The **Ledger Service** turns events into balanced double-entry postings in the **Ledger DB**.
* The **Payout Scheduler** pays sellers from their ledger balances; the **Reconciliation Job** compares the ledger with the PSP's daily **settlement files**.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Buyer pays for an order exactly once

The dangerous moment is a timeout. The buyer clicks "Pay", our server calls the PSP, and the connection drops. Did the charge happen? A naive retry might charge twice; giving up might ship goods that were never paid for. Three tools make retries safe: **idempotency keys**, a **forward-only state machine**, and **passing our own id to the PSP** so the PSP deduplicates too (see [idempotency](supp:distributed-transactions-and-idempotency#idempotency)).

```sql
CREATE TABLE payment_intents (
  id               UUID PRIMARY KEY,            -- our id, also sent to the PSP
  merchant_id      BIGINT       NOT NULL,
  idempotency_key  VARCHAR(64)  NOT NULL,       -- generated by the client per checkout attempt
  request_hash     CHAR(64)     NOT NULL,       -- SHA-256 of the request body
  order_id         VARCHAR(64)  NOT NULL,
  buyer_id         BIGINT       NOT NULL,
  amount_minor     BIGINT       NOT NULL CHECK (amount_minor > 0),
  currency         CHAR(3)      NOT NULL,
  status           VARCHAR(20)  NOT NULL,       -- CREATED, PROCESSING, UNKNOWN, SUCCEEDED, FAILED,
                                                --   PARTIALLY_REFUNDED, REFUNDED
  refunded_minor   BIGINT       NOT NULL DEFAULT 0,
  psp_name         VARCHAR(20),
  psp_reference    VARCHAR(64),
  response_body    JSONB,                       -- stored reply returned to retries
  version          INT          NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ  NOT NULL,
  updated_at       TIMESTAMPTZ  NOT NULL,
  UNIQUE (merchant_id, idempotency_key)
);

CREATE TABLE outbox (
  id           BIGSERIAL PRIMARY KEY,
  aggregate_id UUID        NOT NULL,
  event_type   VARCHAR(40) NOT NULL,            -- e.g. payment.succeeded
  payload      JSONB       NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ
);
```

API:

```
$ curl -X POST https://api.example.com/v1/payments \
    -H "Idempotency-Key: 7c1e9a52-0d4f-4b0e-9f3e-2b9f1c7d8a11" \
    --data '{ "order_id": "ord_123", "amount_minor": 4999, "currency": "USD",
              "payment_token": "tok_from_psp" }'
```

```
{ "payment_id": "a1b2…", "status": "SUCCEEDED" }
```

The **Payment Service** handles the request:

1. Insert the intent with status `CREATED`. If the unique constraint on `(merchant_id, idempotency_key)` fires, this is a retry:
    * same `request_hash` and a final status → return the stored `response_body`;
    * same hash, still `PROCESSING` or `UNKNOWN` → return `409 Conflict` (or `202` with the current status) and **do not** call the PSP again;
    * same hash, still `CREATED` (an earlier attempt crashed before calling the PSP) → continue from step 2; the conditional update in step 3 guarantees that only one attempt reaches the PSP;
    * different hash → return `422`: the key was reused for a different request.
2. Call the risk service; reject early if it says so.
3. Move to `PROCESSING` with a conditional update (`WHERE id = ? AND status = 'CREATED'`); if it changes 0 rows, another attempt owns the payment, so stop. Then call the PSP with **our payment id as the PSP's idempotency key**. If we crash and retry, the PSP recognizes the same key and returns the original result instead of charging again. (Stripe's API, for example, accepts an `Idempotency-Key` header for exactly this purpose.)
4. On a definite answer, update the intent to `SUCCEEDED` or `FAILED` (again conditionally, `WHERE status IN ('PROCESSING', 'UNKNOWN')`), store the response, and insert an outbox row — **all in one local transaction**.
5. On a timeout, mark it `UNKNOWN`, answer the client `202` ("pending"), and **do not** retry with a new key. A status poller later asks the PSP "what happened to payment `a1b2…`?" and resolves it, and the webhook may arrive first anyway.

The state machine only moves forward, so late or duplicated messages cannot undo progress:

```text
CREATED ─► PROCESSING ─► SUCCEEDED ─► PARTIALLY_REFUNDED ─► REFUNDED
                     ├─► FAILED
                     └─► UNKNOWN ─► SUCCEEDED | FAILED   (resolved by webhook or poller)
```

(A full refund goes straight from `SUCCEEDED` to `REFUNDED`; further partial refunds keep the payment in `PARTIALLY_REFUNDED` until the total is refunded.)

**Webhooks** are delivered at least once and possibly out of order. The handler verifies the PSP's signature, then, in one transaction, stores the PSP event id in a `processed_webhooks` table with a unique constraint (duplicates are ignored) and applies the transition only if it is a legal forward move. It returns `2xx` only after that commit (an earlier ack could lose the event) and leaves any heavy work to consumers of the outbox events.

### Use case: Service records money movements in a double-entry ledger

A `balance` column that is incremented and decremented cannot explain *why* it has its value, and a bug silently creates or destroys money. A **double-entry ledger** records every movement as a journal entry with at least two postings whose debits equal credits. Money is only ever moved between accounts, so the sum over all accounts is always zero, and any account's balance can be recomputed from history.

```sql
CREATE TABLE accounts (
  id          BIGINT PRIMARY KEY,
  owner_type  VARCHAR(20) NOT NULL,    -- PLATFORM, SELLER, PSP
  owner_id    BIGINT,
  kind        VARCHAR(30) NOT NULL,    -- psp_receivable, seller_payable, fee_revenue, bank_cash,
                                       --   psp_fees, payouts_in_transit
  currency    CHAR(3)     NOT NULL
);

CREATE TABLE journal_entries (
  id              UUID PRIMARY KEY,
  idempotency_key VARCHAR(100) UNIQUE NOT NULL,  -- e.g. "payment.succeeded:a1b2…"
  description     VARCHAR(200),
  created_at      TIMESTAMPTZ NOT NULL
);

CREATE TABLE postings (
  id            BIGSERIAL PRIMARY KEY,
  journal_id    UUID   NOT NULL REFERENCES journal_entries(id),
  account_id    BIGINT NOT NULL REFERENCES accounts(id),
  direction     CHAR(1) NOT NULL CHECK (direction IN ('D', 'C')),
  amount_minor  BIGINT NOT NULL CHECK (amount_minor > 0),
  currency      CHAR(3) NOT NULL
);
CREATE INDEX postings_by_account ON postings (account_id, id);
```

A $100.00 order with a 10% platform fee, settled by a PSP that charges $3.00:

| Event | Debit | Credit |
|---|---|---|
| Payment succeeded | PSP receivable 100.00 | Seller payable 90.00; Fee revenue 10.00 |
| PSP settles to our bank | Bank cash 97.00; PSP fees 3.00 | PSP receivable 100.00 |
| Payout created | Seller payable 90.00 | Payouts in transit 90.00 |
| Payout confirmed | Payouts in transit 90.00 | Bank cash 90.00 |

The Ledger Service consumes `payment.succeeded`, builds the postings, checks `sum(debits) == sum(credits)` per currency, and inserts the journal entry and its postings in **one transaction**. The journal's `idempotency_key` derived from the event makes redelivered events harmless:

```python
def record(entry_key, postings):
    """postings: list of (account_id, 'D' | 'C', amount_minor, currency)."""
    totals = {}
    for _, direction, amount, currency in postings:
        sign = 1 if direction == "D" else -1
        totals[currency] = totals.get(currency, 0) + sign * amount
    if any(totals.values()):
        raise ValueError("unbalanced journal entry")
    with db.transaction():
        inserted = db.execute(
            "INSERT INTO journal_entries (id, idempotency_key, created_at) "
            "VALUES (gen_random_uuid(), %s, now()) ON CONFLICT DO NOTHING RETURNING id",
            (entry_key,),
        )
        if not inserted:
            return                       # already recorded: duplicate event
        journal_id = inserted[0].id
        for account_id, direction, amount, currency in postings:
            db.execute("INSERT INTO postings (journal_id, account_id, direction, amount_minor, currency) "
                       "VALUES (%s, %s, %s, %s, %s)", (journal_id, account_id, direction, amount, currency))
```

**Refunds** are new journal entries in the opposite direction; nothing is edited. A refund is itself a keyed request: lock the intent row (`SELECT … FOR UPDATE`), reject it if `refunded_minor + amount` would exceed `amount_minor`, record a refund row with its own idempotency key (also sent to the PSP), and increment `refunded_minor` in the same transaction. Without the lock, two concurrent partial refunds could together refund more than was charged.

Balances are read from an `account_balances` table maintained by the same transaction, or recomputed from postings for audits.

### Use case: Service pays out sellers

A nightly **Payout Scheduler** reads each seller's `seller_payable` balance, subtracts any amount held back for disputes, and in **one transaction** creates a `payout` row (amount fixed, idempotency key such as `payout:{seller_id}:{date}`) and posts *Debit seller payable / Credit payouts in transit*. Reserving the money immediately matters: if the payable balance were only reduced when the transfer is confirmed, a transfer still pending at the next run would be paid a second time. The scheduler then calls the PSP's transfer API with the payout key. On confirmation the ledger posts *Debit payouts in transit / Credit bank cash*; on a failed transfer it posts the reverse of the reservation so the money is payable again. A crash in the middle reruns the same stored payout row and key, which neither the PSP nor the ledger will duplicate.

### Use case: Service reconciles with the PSP every day

Even with perfect code, the PSP can reverse a charge (a chargeback), apply a different fee, or settle late. **Reconciliation** is the safety net that proves the books are right.

1. Each day the PSP publishes a settlement report; a job downloads it to the **object store** (keeping the original file for audit).
2. The **Reconciliation Job** parses it into rows `(psp_reference, type, amount, fee, currency, settled_at)` and joins them with our intents and ledger entries on `psp_reference`.
3. Every row falls into a bucket:

| Result | Typical cause | Action |
|---|---|---|
| Matched | Normal case | Post the settlement entry (bank cash, PSP fees) |
| Settled at PSP, but our intent is not `SUCCEEDED` (or has no ledger entry) | Lost webhook while status was `UNKNOWN` | Resolve the intent, post the entries automatically |
| In our DB as `SUCCEEDED`, missing at PSP | Settlement delay, or a real bug | Wait one more cycle, then escalate |
| Amount or fee mismatch | Fee change, partial capture, currency issue | Create an exception case for finance |
| Chargeback | Buyer disputed with their bank | Post a dispute entry, notify the merchant |

4. Unresolved exceptions go to a queue reviewed by the finance team. The job's own summary (counts and totals per bucket) is a key [observability](supp:observability) signal: the "unmatched" count should be close to zero.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Payment system: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Buyer / Checkout", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "risk", "type": "service", "label": "Risk Service", "x": 2, "y": 1 },
    { "id": "api", "type": "service", "label": "Payment API (xN)", "x": 3, "y": 3 },
    { "id": "paydb", "type": "sql", "label": "Payments DB shards", "x": 4, "y": 1 },
    { "id": "replica", "type": "sql", "label": "Read Replicas", "x": 6, "y": 0 },
    { "id": "router", "type": "service", "label": "PSP Router", "x": 4, "y": 5 },
    { "id": "pspa", "type": "external", "label": "PSP A", "x": 6, "y": 5 },
    { "id": "pspb", "type": "external", "label": "PSP B", "x": 6, "y": 7 },
    { "id": "stream", "type": "stream", "label": "Event Stream", "x": 5, "y": 3 },
    { "id": "ledger", "type": "service", "label": "Ledger Service", "x": 7, "y": 3 },
    { "id": "ledgerdb", "type": "sql", "label": "Ledger DB shards", "x": 9, "y": 3 },
    { "id": "recon", "type": "worker", "label": "Reconciliation", "x": 9, "y": 5 },
    { "id": "dw", "type": "analytics", "label": "Finance Warehouse", "x": 9, "y": 1 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "risk" },
    { "from": "api", "to": "paydb" },
    { "from": "paydb", "to": "replica", "label": "replication" },
    { "from": "api", "to": "router" },
    { "from": "router", "to": "pspa" },
    { "from": "router", "to": "pspb", "label": "failover" },
    { "from": "paydb", "to": "stream", "label": "outbox / CDC" },
    { "from": "stream", "to": "ledger" },
    { "from": "ledger", "to": "ledgerdb" },
    { "from": "ledgerdb", "to": "recon" },
    { "from": "ledgerdb", "to": "dw" },
    { "from": "pspa", "to": "recon", "label": "settlements" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, profile, fix the worst bottleneck, repeat.

**Database writes and durability.** About 1,200 payments per second at peak means a few thousand row writes per second (intent insert, two conditional updates, outbox and webhook rows), which one well-tuned relational primary can handle, so start there and keep ACID transactions for the intent + outbox and for each journal entry ([RDBMS](#relational-database-management-system-rdbms)). Use **synchronous replication** to a standby in another availability zone so that a primary failure loses no acknowledged payment (RPO = 0), with automatic [fail-over](#fail-over). Asynchronous [master-slave replication](#master-slave-replication) is fine for the read replicas that serve history pages and the 580 status reads per second. When data volume or write rate outgrows one primary, [shard](#sharding) payments by `merchant_id`, so the intent, its idempotency key and its outbox row always live on one shard. The ledger is harder, because one journal entry touches several accounts; see the next two paragraphs.

**Hot ledger accounts.** Every payment credits the platform's single `fee_revenue` account. If balances are updated in place, every transaction locks that row and throughput collapses. Options: split the hot account into N sub-accounts and pick one at random (sum them for reporting); or keep postings append-only and compute the hot account's balance asynchronously. Seller accounts are naturally spread out.

**Cross-shard journal entries.** If the ledger is sharded by seller, give every shard its own sub-accounts for the platform accounts (`psp_receivable`, `fee_revenue`, …). A payment's entry then touches only its seller's shard, which also solves the hot-account problem. Entries that still span shards (for example moving money between two sellers) should not use two-phase commit: write the entry to the shard of the account that "owns" the event and transfer between shards through an internal **clearing account** with a saga-style pair of entries, each idempotent ([sagas](supp:distributed-transactions-and-idempotency#sagas)). Reconciliation of the clearing account's balance (it should return to zero) detects stuck transfers.

**Dual writes.** Never "update the DB, then publish to Kafka" as two steps. The **transactional outbox** or change data capture on the Payments DB feeds the **Event Stream** ([event-driven architecture](supp:event-driven-architecture)); every consumer deduplicates on the event id. The stream gives us replay: a new consumer, such as the finance warehouse, can rebuild its view from history.

**PSP slowness and outages.** PSP latency ties up request threads. Use strict timeouts, a [circuit breaker](supp:resilience-patterns#circuit-breakers) per PSP and a separate thread pool (bulkhead) per PSP so one slow provider does not starve others. A **PSP Router** can fail over *new* payments to a second PSP; a payment already sent to PSP A must never be retried at PSP B, because it may have succeeded at A. Webhook bursts are absorbed by putting verified webhooks on a durable [queue](#message-queues) and acknowledging the PSP once the enqueue succeeds.

**Status polling load.** Clients polling `GET /payments/{id}` can be answered from replicas, or better, notified by the order service when the outbox event arrives. Cache final states only; non-final states change.

**Multi-region.** Payments are a poor fit for active-active writes, because conflicting updates to the same payment must not be merged. Run active-passive per shard across regions, or home each merchant in one region ([multi-region](supp:multi-region-and-disaster-recovery)). Choose consistency over availability here ([CAP theorem](#cap-theorem)): rejecting a payment for a minute is better than charging twice.

**Security.** Tokenization keeps card data out; still encrypt data at rest and in transit, restrict ledger access, keep an immutable audit log of every manual adjustment, and require two-person approval for manual journal entries ([security](#security)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **What if the client retries with the same key after 24 hours?** Idempotency records need a retention period (for example 24 hours to a few days); after that the key is treated as new, so clients must generate a fresh key per checkout attempt and not reuse old ones.
* **How do you support authorize-then-capture (charge when the item ships)?** Add `AUTHORIZED` and `CAPTURED` states; the ledger posts a memo entry at authorization and the real entries at capture; a job voids authorizations that are about to expire.
* **What if the ledger consumer is down for an hour?** Payments still succeed; events wait in the durable stream and the ledger catches up. Balances shown to sellers are "as of" the last processed event.
* **How do you handle multiple currencies?** Accounts are per currency, journal entries must balance per currency, and conversion is recorded as an explicit exchange entry between currency accounts.
* **How would you prevent a seller from being paid twice?** The payout's idempotency key (`seller + period`), a unique constraint on it, and the same key sent to the PSP's transfer API.
* **Can you delete data for privacy requests?** Financial records usually have legal retention requirements; personal data can be kept in separate tables and pseudonymized while the ledger keeps only ids and amounts.

### Common mistakes

* Using floating point for money, or storing amounts without a currency.
* Retrying a timed-out PSP call with a **new** request id, which is the classic double charge.
* Treating the PSP's synchronous response as the only signal and ignoring webhooks (or the reverse).
* Updating balances in place without a ledger, so mistakes cannot be explained or reversed.
* Publishing events outside the database transaction (dual write) and losing or duplicating them.
* Forgetting reconciliation: no design is correct enough to skip checking against the external source of truth.

## Source(s) and further reading

* [Designing robust and predictable APIs with idempotency (Stripe)](https://stripe.com/blog/idempotency)
* [Double-entry bookkeeping](https://en.wikipedia.org/wiki/Double-entry_bookkeeping)
* [Payment service provider](https://en.wikipedia.org/wiki/Payment_service_provider)
* [PCI Security Standards Council](https://www.pcisecuritystandards.org/)
* [Pattern: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)
* [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency)
* [Design Mint.com](primer:solutions/system_design/mint/README.md) — the primer's worked problem with financial transactions
