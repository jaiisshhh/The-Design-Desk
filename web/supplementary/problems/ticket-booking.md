# Design a Movie Ticket Booking System (BookMyShow)

*A ticket booking system lets people find a movie, pick a showtime, choose exact seats on a seat map and pay for them. Most of the traffic is ordinary browsing, but the heart of the problem is a tiny piece of shared state with a hard rule: a seat for a given show can be sold to exactly one person. That rule has to hold while thousands of people click on the same seats for an opening-night premiere, while users take minutes to type their card details, and while payments fail or arrive late. The design is about short-lived, expiring holds, conflict-safe updates, and keeping the crowd away from the database.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** browses movies, cinemas and showtimes in their city
* **User** views the seat map for a show with current availability
* **User** selects up to 10 seats and the service holds them for 10 minutes while the user pays
* **User** pays and receives a confirmed booking with tickets
* **Service** never sells the same seat for the same show twice
* **Service** releases seats automatically when a hold expires or a payment fails
* **Service** stays responsive during flash sales for blockbuster openings

#### Out of scope

* Dynamic pricing, offers and loyalty points
* Reviews, ratings and recommendations
* Cinema-side administration (adding screens, scheduling shows) beyond a simple catalog
* Refund policies (we note how cancellations release seats)

### Constraints and assumptions

#### State assumptions

* 5,000 cinemas × 5 screens = 25,000 screens; 5 shows per screen per day = **125,000 shows per day**
* Average screen size 200 seats, so 25 million seats per day are on sale
* 1 million bookings per day, 2.5 seats each on average (2.5 million tickets)
* About half of all holds are abandoned, so 2 million holds per day
* 100 million browse requests per day (listings, showtimes, seat maps)
* Normal peak traffic is 3× the daily average
* Flash sale: when a blockbuster opens booking, 2 million users try to book within the first 5 minutes
* Booking correctness needs strong consistency; browsing can be a few seconds stale

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Bookings: 1 million / 86,400 s ≈ **12 bookings per second** on average, ~35 at peak
* Holds: 2 million / 86,400 s ≈ **23 hold attempts per second** on average, ~70 at peak
* Browsing: 100 million / 86,400 s ≈ **1,200 requests per second** on average, ~3,500 at peak
* Flash sale: 2 million users / 300 s ≈ **6,700 hold attempts per second**, all aimed at one movie's opening shows
    * If those are 2,000 shows × 200 seats = 400,000 seats, most attempts *must* fail or wait — the system's job is to make them fail fast and fairly
    * If each user also refreshes the seat map ~5 times, that is ~33,000 seat-map reads per second
* Storage:
    * Seat inventory: 25 million `show_seats` rows per day × ~50 bytes ≈ 1.25 GB per day, ~460 GB per year (old shows can be archived)
    * Bookings: 1 million × ~500 bytes = 0.5 GB per day, ~180 GB per year

Normal traffic is small; one relational database could almost handle it. The design is driven by **correctness under contention** and by the **flash-sale spike**, not by average volume.

Handy conversion guide:

* 86,400 seconds per day; ~2.5 million seconds per month
* 1 million per day ≈ 11.6 per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Ticket booking: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "User App / Web", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 3 },
    { "id": "catalog", "type": "service", "label": "Catalog Service", "x": 4, "y": 1 },
    { "id": "catdb", "type": "sql", "label": "Catalog DB", "x": 6, "y": 1 },
    { "id": "booking", "type": "service", "label": "Booking Service", "x": 4, "y": 4 },
    { "id": "bdb", "type": "sql", "label": "Booking DB", "x": 6, "y": 4 },
    { "id": "pay", "type": "external", "label": "Payment Gateway", "x": 8, "y": 4 },
    { "id": "sweeper", "type": "scheduler", "label": "Hold Expiry Sweeper", "x": 6, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "catalog", "label": "movies, shows" },
    { "from": "lb", "to": "booking", "label": "holds, bookings" },
    { "from": "catalog", "to": "catdb" },
    { "from": "booking", "to": "bdb", "label": "seat updates" },
    { "from": "booking", "to": "pay", "label": "charge" },
    { "from": "pay", "to": "booking", "label": "webhook" },
    { "from": "sweeper", "to": "bdb", "label": "release expired" }
  ]
}
```

* The **Catalog Service** serves movies, cinemas and showtimes — read-mostly data that is easy to cache.
* The **Booking Service** owns seat inventory. It places **holds**, creates **bookings**, talks to the **payment gateway**, and confirms or releases seats when the payment result arrives (usually via a webhook).
* The **Booking DB** is a relational database: we need transactions and conditional updates across several seat rows at once ([RDBMS](#relational-database-management-system-rdbms), [ACID](#database)).
* A **sweeper** periodically releases holds that have expired so seat maps look accurate.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User views the seat map

```sql
CREATE TABLE shows (
    show_id    BIGINT PRIMARY KEY,
    movie_id   BIGINT      NOT NULL,
    screen_id  BIGINT      NOT NULL,
    starts_at  TIMESTAMP   NOT NULL,
    status     VARCHAR(16) NOT NULL          -- scheduled | on_sale | closed | cancelled
);

CREATE TABLE seats (                         -- the physical layout of a screen
    seat_id     BIGINT PRIMARY KEY,
    screen_id   BIGINT      NOT NULL,
    row_label   VARCHAR(2)  NOT NULL,
    seat_number INT         NOT NULL,
    seat_class  VARCHAR(16) NOT NULL         -- regular | premium | recliner
);

CREATE TABLE show_seats (                    -- one row per seat per show: the inventory
    show_id          BIGINT     NOT NULL REFERENCES shows(show_id),
    seat_id          BIGINT     NOT NULL REFERENCES seats(seat_id),
    status           VARCHAR(8) NOT NULL DEFAULT 'AVAILABLE',  -- AVAILABLE | HELD | BOOKED
    price_cents      INT        NOT NULL,
    hold_id          UUID,
    hold_expires_at  TIMESTAMP,
    booking_id       BIGINT,
    version          INT        NOT NULL DEFAULT 0,
    PRIMARY KEY (show_id, seat_id)
);
CREATE INDEX idx_show_seats_hold ON show_seats (hold_id);
CREATE INDEX idx_show_seats_expiring ON show_seats (hold_expires_at) WHERE status = 'HELD';
```

```text
GET /v1/shows/88123/seats
{"show_id": 88123, "seats": [{"seat_id": 501, "row": "F", "number": 12,
  "class": "premium", "price_cents": 1450, "state": "available"}, ...]}
```

A seat is **effectively available** if it is `AVAILABLE`, or `HELD` with `hold_expires_at` in the past. Treating expired holds as available at read and write time (**lazy expiry**) means correctness never depends on the sweeper running on time.

The seat map is the most-read part of the booking flow, but it is only advisory: the real check happens when the user tries to hold seats. So it can be served from a cache (a 200-seat status bitmap per show fits in a few dozen bytes) refreshed every second or two, and invalidated by booking events.

### Use case: User holds seats

```text
POST /v1/shows/88123/holds
Idempotency-Key: 2f1c-...
{"seat_ids": [501, 502]}

201 Created  {"hold_id": "b3e1...", "expires_at": "2026-12-11T19:40:00Z"}
409 Conflict {"error": "seats_unavailable", "seat_ids": [502]}
```

This is the critical section. Three ways to make it safe:

| Approach | How | Trade-off |
|---|---|---|
| Pessimistic locking | `SELECT ... FOR UPDATE` on the seat rows (in seat order), check, update, commit | Simple; concurrent requests for the same seats queue on row locks |
| Optimistic concurrency | Read rows with their `version`; `UPDATE ... WHERE version = :read_version`; if any update touches 0 rows, roll back | No locks while reading; the loser gets a fast conflict and picks other seats |
| In-memory holds (Redis `SET key value NX PX 600000`) | One key per seat, multi-seat atomicity via a Lua script | Very fast for hot shows, but a second source of truth that must be reconciled with the database |

Whatever the approach, **never hold a database lock while the user is paying**. Locks last milliseconds; the 10-minute reservation is represented as data (`status = 'HELD'`, `hold_expires_at`). We use optimistic concurrency, which fits a workload where most requests for most shows do not collide:

```python
from datetime import timedelta
import uuid

HOLD_TTL = timedelta(minutes=10)
MAX_SEATS = 10


def hold_seats(conn, show_id: int, seat_ids: list[int], user_id: int,
               idempotency_key: str) -> str:
    seat_ids = sorted(set(seat_ids))           # a fixed order means no deadlocks between holds
    if not 1 <= len(seat_ids) <= MAX_SEATS:
        raise ValueError(f"choose between 1 and {MAX_SEATS} seats")
    hold_id = str(uuid.uuid4())
    with conn.transaction():                   # rolls back on any exception
        rows = conn.execute(
            """SELECT seat_id, status, hold_expires_at < now() AS expired, version
                 FROM show_seats
                WHERE show_id = %s AND seat_id = ANY(%s)
                ORDER BY seat_id""",
            (show_id, seat_ids),
        ).fetchall()
        taken = [r.seat_id for r in rows
                 if not (r.status == "AVAILABLE" or (r.status == "HELD" and r.expired))]
        if taken or len(rows) != len(seat_ids):
            raise SeatsUnavailable(taken)
        for r in rows:
            updated = conn.execute(
                """UPDATE show_seats
                      SET status = 'HELD', hold_id = %s,
                          hold_expires_at = now() + %s, version = version + 1
                    WHERE show_id = %s AND seat_id = %s AND version = %s""",
                (hold_id, HOLD_TTL, show_id, r.seat_id, r.version),
            ).rowcount
            if updated != 1:                   # someone changed this seat after we read it
                raise SeatsUnavailable([r.seat_id])
        conn.execute(
            "INSERT INTO holds (hold_id, show_id, user_id, idempotency_key, expires_at, status) "
            "VALUES (%s, %s, %s, %s, now() + %s, 'ACTIVE')",
            (hold_id, show_id, user_id, idempotency_key, HOLD_TTL),
        )
    return hold_id
```

* **All or nothing.** If even one seat is gone, the transaction rolls back and no seat is held — users do not want two of their three seats.
* **Why the version check works.** If two transactions read version 7 of seat 502, the first `UPDATE ... WHERE version = 7` succeeds and makes it 8. The second waits for the first's row lock; under PostgreSQL's default READ COMMITTED level it then re-checks the condition against the newly committed row, finds version 8, and updates 0 rows ([optimistic concurrency](https://en.wikipedia.org/wiki/Optimistic_concurrency_control)). Under REPEATABLE READ or SERIALIZABLE, PostgreSQL instead aborts the second transaction with a serialization failure; MySQL/InnoDB's `UPDATE` always checks the latest committed row and updates 0 rows. All of these must be reported as "seat taken" (or retried), never as success — know which one your database gives you ([transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)).
* **Deadlocks.** Holds lock seats in `seat_id` order, so two holds cannot deadlock each other. Statements that touch many seats in arbitrary order (confirmation, the sweeper) still can; the database detects the cycle and aborts one transaction, which is retried.
* **Limits.** Cap seats per hold and active holds per user, so one person (or bot) cannot freeze a whole screen.
* The idempotency key makes a retried request return the same hold rather than create a second one ([idempotency](supp:distributed-transactions-and-idempotency#idempotency)). Store it on the hold row itself, so the key and the hold commit or roll back together:

```sql
CREATE TABLE holds (
    hold_id          UUID        PRIMARY KEY,
    show_id          BIGINT      NOT NULL,
    user_id          BIGINT      NOT NULL,
    idempotency_key  VARCHAR(64) NOT NULL,
    expires_at       TIMESTAMP   NOT NULL,
    status           VARCHAR(16) NOT NULL,   -- ACTIVE | CONVERTED | RELEASED
    UNIQUE (user_id, idempotency_key)
);
```

A retry whose original succeeded hits the unique constraint (rolling back its own seat updates); the service then looks up and returns the existing hold instead of an error. In practice it checks for an existing hold with that key first, because the retry's seat check would otherwise fail on seats the original already holds.

### Use case: User pays and the booking is confirmed

```text
POST /v1/bookings
Idempotency-Key: 7d9a-...
{"hold_id": "b3e1..."}

201 Created {"booking_id": 5521, "status": "PENDING_PAYMENT", "amount_cents": 2900,
             "payment": {"provider_session": "..."}}
```

```sql
CREATE TABLE bookings (
    booking_id       BIGINT PRIMARY KEY,
    hold_id          UUID        NOT NULL UNIQUE,     -- one booking per hold
    user_id          BIGINT      NOT NULL,
    show_id          BIGINT      NOT NULL,
    amount_cents     INT         NOT NULL,
    status           VARCHAR(16) NOT NULL,            -- PENDING_PAYMENT | CONFIRMED | FAILED | REFUNDED
    payment_ref      VARCHAR(64),
    idempotency_key  VARCHAR(64) NOT NULL UNIQUE,
    created_at       TIMESTAMP   NOT NULL
);
```

1. Creating the booking extends the hold once by a short **payment grace period** (say 5 minutes), so a user who is mid-payment does not lose seats at the 10-minute mark.
2. The client completes payment with the gateway. The gateway notifies us through a **webhook** (and the client also polls), carrying our `booking_id`.
3. On success, one transaction converts the hold into a sale:

```sql
BEGIN;
UPDATE bookings SET status = 'CONFIRMED', payment_ref = :payment_ref
 WHERE booking_id = :booking_id AND status = 'PENDING_PAYMENT';
-- 0 rows => duplicate webhook (already handled): ROLLBACK and stop; no refund
UPDATE show_seats
   SET status = 'BOOKED', booking_id = :booking_id, version = version + 1
 WHERE hold_id = :hold_id AND status = 'HELD';
-- must update exactly the number of seats in the hold; otherwise ROLLBACK,
-- mark the booking FAILED in a new transaction, and refund
UPDATE holds SET status = 'CONVERTED' WHERE hold_id = :hold_id;
COMMIT;
```

* **Webhooks arrive more than once.** The `status = 'PENDING_PAYMENT'` condition makes confirmation idempotent. It is checked **first**: if the seat update ran first, a duplicate webhook would find the seats already `BOOKED`, see "too few rows" and wrongly refund a good booking.
* **Late payments.** The condition is `hold_id = :hold_id`, not "hold not expired". If the hold expired but the seats were neither swept nor re-held, the rows still carry our `hold_id` and the booking succeeds. If the sweeper released a seat or someone else re-held it in the meantime, fewer rows match, we roll back and **refund automatically**. The grace period makes this rare.
* **Failed payments** mark the booking `FAILED` and release the hold immediately.
* This is a small [saga](supp:distributed-transactions-and-idempotency#sagas): hold → charge → confirm, with release and refund as compensations. A **reconciliation job** periodically asks the gateway about bookings stuck in `PENDING_PAYMENT`, in case a webhook was lost.
* A confirmed booking emits an event (through an outbox) that triggers ticket generation (a QR code with a signed booking id) and an email or push notification.

### Use case: Expired holds are released

```sql
UPDATE show_seats
   SET status = 'AVAILABLE', hold_id = NULL, hold_expires_at = NULL, version = version + 1
 WHERE status = 'HELD' AND hold_expires_at < now() - interval '1 minute'
RETURNING show_id, seat_id;
```

The sweeper runs every few seconds in small batches, using the partial index on `hold_expires_at`. Thanks to lazy expiry it is a cosmetic job — it keeps seat maps accurate and publishes "seats released" events to refresh caches — not a correctness requirement.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Ticket booking: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "User App / Web", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN (posters, static)", "x": 1, "y": 1 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 2, "y": 3 },
    { "id": "catalog", "type": "service", "label": "Catalog Service", "x": 4, "y": 1 },
    { "id": "ccache", "type": "cache", "label": "Catalog & Seat Cache", "x": 6, "y": 0 },
    { "id": "catdb", "type": "sql", "label": "Catalog DB + Replicas", "x": 8, "y": 1 },
    { "id": "waiting", "type": "service", "label": "Virtual Waiting Room", "x": 4, "y": 4 },
    { "id": "booking", "type": "service", "label": "Booking Service", "x": 6, "y": 4 },
    { "id": "bdb", "type": "sql", "label": "Booking DB (by show)", "x": 8, "y": 4 },
    { "id": "pay", "type": "external", "label": "Payment Gateway", "x": 8, "y": 6 },
    { "id": "sweeper", "type": "scheduler", "label": "Hold Expiry Sweeper", "x": 6, "y": 6 },
    { "id": "events", "type": "stream", "label": "Booking Events", "x": 9, "y": 3 },
    { "id": "notify", "type": "worker", "label": "Tickets & Notify", "x": 9, "y": 0 }
  ],
  "edges": [
    { "from": "client", "to": "cdn" },
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "catalog" },
    { "from": "catalog", "to": "ccache" },
    { "from": "ccache", "to": "catdb", "label": "miss" },
    { "from": "lb", "to": "waiting", "label": "book" },
    { "from": "waiting", "to": "booking", "label": "admitted" },
    { "from": "booking", "to": "bdb", "label": "hold / confirm" },
    { "from": "booking", "to": "pay" },
    { "from": "pay", "to": "booking", "label": "webhook" },
    { "from": "sweeper", "to": "bdb" },
    { "from": "booking", "to": "ccache", "label": "seat updates" },
    { "from": "bdb", "to": "events", "label": "outbox" },
    { "from": "events", "to": "notify" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Load test the flash-sale scenario specifically; average traffic will not reveal the problems.

**1. Flash-sale stampede (~6,700 hold attempts per second on one movie).** Letting 2 million people hammer the hold endpoint produces mostly conflicts, angry users and an overloaded database. Put a **virtual waiting room** in front of the booking flow for hot shows: users get a queue position, and the room admits them at a rate the booking path can serve (for example, a few hundred per second per movie), issuing a short-lived signed token that the Booking Service requires. It is fair (first come, first served), shows progress, and turns an overload into a wait ([back pressure](#back-pressure), [load shedding](supp:resilience-patterns#load-shedding-and-graceful-degradation)). Combine it with per-user and per-IP [rate limits](supp:rate-limiting) and bot detection.

**2. Seat-map reads (~33,000 per second in a flash sale).** Serve them from the cache, not the database: a per-show bitmap updated by booking events, with a TTL of a second or two. Clients can receive changes over server-sent events instead of polling ([real-time communication](supp:real-time-communication)). A slightly stale map is fine because the hold itself is checked against the database.

**3. Booking database.** Total write volume is small, but it must be strongly consistent.

* [Shard](#sharding) `show_seats`, holds and bookings by `show_id` (or by cinema), so every hold and confirmation is a single-shard transaction and a hot premiere only affects its own shard.
* Use **synchronous replication** to a standby for [fail-over](#fail-over). With asynchronous replication, a failover could lose a just-confirmed booking and the seat could be sold again — exactly the failure we must never have ([replication trade-offs](#disadvantages-replication)).
* Users' booking history is a different access pattern (by `user_id`): maintain a [denormalized](#denormalization) per-user copy fed by booking events.

**4. Extreme hot shows.** If one show's shard still cannot keep up, an alternative is a **single-writer seat allocator** per hot show: an in-memory actor that serializes all requests for that show, processes them without lock contention, and writes results through to the database. It is fast and simple to reason about, but it must persist each decision before acknowledging it and needs failover.

**5. Catalog and browsing.** Read-heavy and tolerant of staleness: [cache-aside](#cache-aside), [read replicas](#master-slave-replication), and a [CDN](#content-delivery-network) for posters and static assets. A search index over movies and cinemas handles text search.

**6. Payments and side effects.** The gateway is slow and occasionally unavailable; wrap it in timeouts and a [circuit breaker](supp:resilience-patterns#circuit-breakers), and never let it block seat transactions. Tickets and notifications are produced asynchronously from the booking event stream via a [transactional outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you offer "best available" seats?** Run a seat-selection function (contiguous seats in the best rows, no single-seat gaps) inside the same hold transaction, retrying with the next candidate block on conflict.
* **What if the payment succeeds but the seats were resold?** The confirm transaction updates fewer rows than expected, so it rolls back, refunds automatically and tells the user; the grace period keeps this rare.
* **How do cancellations work?** Within policy, one database transaction marks the booking `REFUNDED`, returns its seats to `AVAILABLE` and writes an outbox event; a worker then calls the gateway's refund API with the booking id as the idempotency key. The external refund cannot be part of the database transaction, so it is retried until it succeeds.
* **Why not just use Redis for everything?** Redis holds are fast, but sales must survive crashes and failovers; keep the database as the source of truth and use Redis only as an accelerator.
* **How does this change for hotel rooms?** Rooms of a type are interchangeable and booked over date ranges, so inventory becomes a count per room type per night rather than one row per seat; the hold-then-confirm flow stays the same ([hotel reservation problem](supp:problems/hotel-reservation)).
* **How do you stop scalpers?** Limits on seats and active holds per account, payment-instrument checks, waiting-room tokens bound to the session, and rate limiting at the edge.

### Common mistakes

* Check-then-act without atomicity ("SELECT available seats, then UPDATE") — two users both see the seat as free.
* Holding a database lock or transaction open during payment.
* Relying on a background job for hold expiry instead of treating expired holds as available.
* Using asynchronous replication for the booking database and calling it "consistent".
* Sizing for average traffic and forgetting the flash sale.
* Confirming bookings on webhook delivery without idempotency, so duplicate webhooks issue duplicate tickets (or, if checks run in the wrong order, refund a valid booking).

## Source(s) and further reading

* [PostgreSQL: Explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html)
* [PostgreSQL: Transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
* [Optimistic concurrency control](https://en.wikipedia.org/wiki/Optimistic_concurrency_control)
* [Optimistic Offline Lock (Martin Fowler)](https://martinfowler.com/eaaCatalog/optimisticOfflineLock.html)
* [Designing robust and predictable APIs with idempotency (Stripe)](https://stripe.com/blog/idempotency)
* [Distributed transactions and idempotency](supp:distributed-transactions-and-idempotency)
