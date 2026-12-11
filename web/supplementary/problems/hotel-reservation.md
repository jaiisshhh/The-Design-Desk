# Design a Hotel Reservation System

*A hotel chain (or a booking site) lets guests search for hotels, see which room types are available for their dates, and reserve and pay. Unlike many design problems, the traffic here is modest. What makes it interesting is **correctness under concurrency**: two guests clicking "Book" for the last deluxe room on New Year's Eve at the same moment must not both get it, unless the hotel deliberately overbooks, and then only by the amount it chose. The interview tests how you model inventory, which locking strategy you pick and why, and how booking interacts with payments and holds.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Guest** searches hotels by city and dates and sees available room types with prices
* **Guest** reserves one or more rooms of a room type for a date range and pays; the system never sells more rooms than the hotel's limit for any night
* **Guest** retries a booking request safely (no duplicate reservations from double clicks or network retries)
* **Guest** cancels or changes a reservation, and the rooms return to inventory
* **Hotel manager** sets room counts, rates and an **overbooking** percentage per room type and date
* **Service** releases unpaid holds automatically after a timeout
* **Service** is highly available; search may be slightly stale, booking must be exact

#### Out of scope

* Dynamic pricing and revenue management algorithms
* Assigning a specific room number (done at check-in by the front desk)
* Loyalty programmes, reviews, ranking of search results
* The payment provider's internals (see [Design a Payment System](supp:problems/payment-system))

### Constraints and assumptions

#### State assumptions

* **5,000 hotels**, **1 million rooms** in total (200 per hotel on average), about **10 room types** per hotel
* Average occupancy **70%**, average stay **3 nights**
* About **100 searches per reservation**
* Peak traffic is **10×** average (sales, holiday seasons)
* Inventory is open for booking **2 years** ahead
* Booking p99 latency under 1 second; search under 300 ms

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Room-nights sold per day: 1,000,000 × 70% = 700,000
* Reservations per day: 700,000 / 3 nights ≈ **233,000**
    * 233,333 / 86,400 ≈ **2.7 reservations per second**; peak ≈ **27 per second**
* Searches per day: 233,000 × 100 ≈ 23.3 million → 23,300,000 / 86,400 ≈ **270 per second**; peak ≈ **2,700 per second**
* Inventory rows: 5,000 hotels × 10 room types × 730 days = **36.5 million rows** × ~50 bytes ≈ **1.8 GB**
* Reservations: 233,000 × 365 ≈ **85 million per year** × ~500 bytes ≈ **43 GB per year**

Everything fits comfortably in one relational database with replicas. The design pressure is **contention on a few hot rows** and **consistency between holds, payments and inventory**, not volume. If the interviewer scales this to a booking platform with hundreds of times more properties, the Step 4 sharding discussion applies.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Hotel reservation: high-level design",
  "nodes": [
    { "id": "guest", "type": "client", "label": "Guest App / Web", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "search", "type": "service", "label": "Search Service", "x": 3, "y": 1 },
    { "id": "idx", "type": "search", "label": "Hotel Search Index", "x": 5, "y": 0 },
    { "id": "cache", "type": "cache", "label": "Availability Cache", "x": 5, "y": 2 },
    { "id": "resv", "type": "service", "label": "Reservation Service", "x": 3, "y": 4 },
    { "id": "db", "type": "sql", "label": "Inventory & Bookings", "x": 5, "y": 4 },
    { "id": "psp", "type": "external", "label": "Payment Provider", "x": 5, "y": 6 },
    { "id": "expiry", "type": "worker", "label": "Hold Expiry Worker", "x": 7, "y": 5 },
    { "id": "admin", "type": "client", "label": "Hotel Manager", "x": 0, "y": 6 },
    { "id": "hotelsvc", "type": "service", "label": "Hotel Mgmt Service", "x": 3, "y": 6 }
  ],
  "edges": [
    { "from": "guest", "to": "lb" },
    { "from": "lb", "to": "search" },
    { "from": "lb", "to": "resv" },
    { "from": "search", "to": "idx", "label": "city, geo" },
    { "from": "search", "to": "cache", "label": "availability" },
    { "from": "resv", "to": "db", "label": "transaction" },
    { "from": "resv", "to": "psp", "label": "charge" },
    { "from": "db", "to": "cache", "label": "change events" },
    { "from": "db", "to": "expiry", "label": "expired holds" },
    { "from": "admin", "to": "hotelsvc" },
    { "from": "hotelsvc", "to": "db", "label": "rooms, rates" }
  ]
}
```

* The **Search Service** finds candidate hotels in a **search index** (by city or location) and checks availability and prices in an **availability cache** that may lag the database by a second or two.
* The **Reservation Service** is the only writer of bookings. It runs each booking as a short ACID transaction in the **Inventory & Bookings** database, the single source of truth ([RDBMS](#relational-database-management-system-rdbms)).
* Payment goes through an external **payment provider**; a booking is *held* until payment succeeds, and the **Hold Expiry Worker** releases holds that are never paid.
* Hotel managers maintain room counts, rates and overbooking limits through the **Hotel Mgmt Service**.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Hotel manager sets inventory and overbooking policy

The key modelling decision: **sell room types, not rooms.** Guests book "a deluxe king for 3 nights", and the hotel assigns room 512 at check-in. Booking specific rooms would fragment the calendar (a free room on Monday and a different free room on Tuesday could not be combined) and makes the counting problem much harder. So inventory is a counter **per hotel, per room type, per night**:

```sql
CREATE TABLE room_types (
  room_type_id  BIGINT PRIMARY KEY,
  hotel_id      BIGINT       NOT NULL,
  name          VARCHAR(100) NOT NULL,
  max_occupancy SMALLINT     NOT NULL
);

CREATE TABLE room_type_inventory (
  hotel_id       BIGINT NOT NULL,
  room_type_id   BIGINT NOT NULL,
  stay_date      DATE   NOT NULL,              -- the night of stay_date
  total_rooms    INT    NOT NULL,              -- physical rooms of this type in service
  sell_limit     INT    NOT NULL,              -- rooms we may sell, including overbooking
  total_reserved INT    NOT NULL DEFAULT 0,
  version        BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (hotel_id, room_type_id, stay_date),
  CHECK (total_reserved >= 0),
  CHECK (total_reserved <= sell_limit)
);

CREATE TABLE rates (
  hotel_id     BIGINT NOT NULL,
  room_type_id BIGINT NOT NULL,
  stay_date    DATE   NOT NULL,
  rate_plan    VARCHAR(20) NOT NULL,           -- e.g. FLEX, NON_REFUNDABLE
  price_minor  BIGINT NOT NULL,
  currency     CHAR(3) NOT NULL,
  PRIMARY KEY (hotel_id, room_type_id, stay_date, rate_plan)
);
```

**Overbooking policy.** Some guests cancel late or never show up, so hotels often sell slightly more rooms than they have. The manager sets a percentage per room type (and optionally per date), and the service stores the resulting integer:

```text
sell_limit = (total_rooms × (100 + overbooking_pct)) // 100      -- integer arithmetic
e.g. 40 rooms, 5% → 4,200 // 100 = 42 sellable; 10 rooms, 5% → 1,050 // 100 = 10
```

Compute it with integers (percentage as a whole number or basis points). The floating-point version `floor(total_rooms × (1 + pct / 100))` can be off by one: for 100 rooms at 15% it gives 114 instead of 115, because 1.15 is not exactly representable.

Keeping the limit as a plain column means the booking path never computes policy; the `CHECK` constraint enforces it **inside the database**, as a last line of defence against application bugs. Policies can be stricter for non-refundable rates or peak dates. When the hotel really is overbooked on the night, operations "walk" a guest to a comparable hotel; that cost is why the percentage is a business decision, not an engineering one. If a manager lowers `total_rooms` (rooms out of service), the new `sell_limit` cannot drop below `total_reserved` without failing the constraint, which forces an explicit decision about existing bookings.

### Use case: Guest reserves a room type for a date range

```
POST /v1/reservations
{ "reservation_id": "9b1d6c2e-…",              ← generated by the client when the booking page loads
  "hotel_id": 17, "room_type_id": 1702, "check_in": "2026-12-30", "check_out": "2027-01-02",
  "rooms": 1, "rate_plan": "FLEX", "guest": { … } }
→ 201 { "reservation_id": "9b1d6c2e-…", "status": "HELD", "hold_expires_at": "…", "total": "…" }
```

```sql
CREATE TABLE reservations (
  reservation_id  UUID PRIMARY KEY,            -- doubles as the idempotency key
  hotel_id        BIGINT NOT NULL,
  room_type_id    BIGINT NOT NULL,
  guest_id        BIGINT NOT NULL,
  check_in        DATE   NOT NULL,
  check_out       DATE   NOT NULL,             -- exclusive: nights are check_in … check_out − 1
  rooms           SMALLINT NOT NULL,
  status          VARCHAR(12) NOT NULL,        -- HELD, CONFIRMED, CANCELLED, EXPIRED
  hold_expires_at TIMESTAMPTZ,
  total_minor     BIGINT NOT NULL,
  currency        CHAR(3) NOT NULL,
  payment_id      UUID,
  version         INT NOT NULL DEFAULT 0,
  CHECK (check_out > check_in)
);
```

**Idempotency.** Because the client generates `reservation_id` once per booking attempt, a double click or a retry after a timeout inserts the same primary key; the second insert fails, its whole transaction (including the inventory updates) rolls back, and the service returns the existing reservation ([idempotency keys](supp:distributed-transactions-and-idempotency#idempotency)).

**Preventing double booking.** A stay of three nights touches three inventory rows, and all three must succeed or none. Without concurrency control, two transactions can both read `total_reserved = 41, sell_limit = 42`, both decide there is room, and both write 42: one room sold twice (a *lost update*). Three ways to prevent it:

| Strategy | How | Good when | Watch out for |
|---|---|---|---|
| **Pessimistic locking** | `SELECT … FOR UPDATE` on the night rows, check, then update | High contention on the same rows | Locks held for the whole transaction; lock rows in date order to avoid deadlocks |
| **Optimistic locking** | Read rows with their `version`; `UPDATE … WHERE version = :v`; if any update affects 0 rows, roll back and retry | Low contention (most hotels, most dates) | Under heavy contention most attempts retry and fail |
| **Conditional update / constraint** | `UPDATE … SET total_reserved = total_reserved + :n WHERE … AND total_reserved + :n <= sell_limit`; check the row count | Simple and fast; the database re-checks the condition on the latest row version | Logic lives in SQL; still needs the row-count check across nights |

The optimistic version, all in one transaction:

```sql
BEGIN;
SELECT stay_date, total_reserved, sell_limit, version
  FROM room_type_inventory
 WHERE hotel_id = 17 AND room_type_id = 1702
   AND stay_date >= DATE '2026-12-30' AND stay_date < DATE '2027-01-02';
-- Application: expect 3 rows and total_reserved + 1 <= sell_limit for each; else ROLLBACK ("sold out").

UPDATE room_type_inventory
   SET total_reserved = total_reserved + 1, version = version + 1
 WHERE hotel_id = 17 AND room_type_id = 1702 AND stay_date = DATE '2026-12-30' AND version = 812;
-- … one UPDATE per night (or one statement with a VALUES list); each must report 1 row, else ROLLBACK and retry.

INSERT INTO reservations (reservation_id, hotel_id, room_type_id, guest_id, check_in, check_out,
                          rooms, status, hold_expires_at, total_minor, currency)
VALUES ('9b1d6c2e-…', 17, 1702, 501, '2026-12-30', '2027-01-02', 1, 'HELD',
        now() + interval '15 minutes', 89700, 'EUR');
COMMIT;
```

**Which to choose?** At ~27 bookings per second spread over 50,000 room types, conflicts are rare, so optimistic locking (or the even simpler conditional update) is a good default: no locks are held while the application thinks. For a few hot inventories, such as a festival weekend, the conditional update avoids the retry storms of optimistic locking: each night's row is locked by its `UPDATE` and held until the transaction commits, but the transaction is only a few statements long with no application think time, so waits are short. Update the nights in date order so two multi-night bookings cannot deadlock. The `CHECK` constraint makes overselling impossible even if application code is wrong. Isolation matters here too: these patterns are safe under the default *read committed* level because the decisive check happens in the `UPDATE`'s `WHERE` clause or via the version column, not in an earlier read ([consistency vs isolation](supp:consistency-models-and-pacelc)).

### Use case: Guest pays, or the hold expires

Booking spans two systems: our database and the payment provider. They cannot share a transaction, so the flow is a small **saga** ([sagas](supp:distributed-transactions-and-idempotency#sagas)):

```text
1. Reserve inventory + insert reservation (HELD, expires in 15 min)      ── one DB transaction
2. Charge via the PSP with idempotency key = reservation_id
3a. Success → UPDATE reservations SET status='CONFIRMED' WHERE id=? AND status='HELD'
3b. Failure → compensate: release inventory + status='CANCELLED'          ── one DB transaction
4. Never paid → Hold Expiry Worker: release inventory + status='EXPIRED'  ── one DB transaction
```

* Every transition is conditional on the current status (`WHERE status = 'HELD'`), so a payment webhook that arrives after the hold expired cannot silently confirm a reservation whose rooms were released. That race is resolved explicitly: re-reserve if rooms remain, otherwise refund.
* The expiry worker scans `WHERE status = 'HELD' AND hold_expires_at < now()` using an index on `(status, hold_expires_at)`.
* Holds give the guest a guaranteed room while typing card details, at the price of temporarily blocking inventory; 10–15 minutes is a common compromise.

### Use case: Guest cancels or changes a reservation

Cancellation is the mirror image, in one transaction: `UPDATE reservations SET status = 'CANCELLED' WHERE reservation_id = ? AND status = 'CONFIRMED'`. Only if that changed exactly one row, decrement `total_reserved` by `rooms` for each night. If it changed zero rows, the reservation was already cancelled (or expired): report success but **do not** touch inventory, otherwise a retried cancel would release rooms twice. A refund follows according to the rate plan, keyed by the reservation id so it is also issued once. A **date change** is "release old nights + reserve new nights" in the same transaction (release first, so overlapping nights are not falsely sold out), so the guest never ends up with neither booking, and because all rows belong to the same hotel, the transaction stays local.

### Use case: Guest searches for available hotels

1. Find candidate hotels in the **search index** by city or by distance ([geospatial indexing](supp:geospatial-indexing)) plus filters (stars, amenities).
2. For each candidate room type, check that every night in the range has `total_reserved + rooms <= sell_limit`, using the **availability cache**: `avail:{hotel_id}:{room_type_id}` → a compact array of remaining rooms per date for the next 730 days, kept up to date from database change events.
3. Price = sum of nightly rates for the chosen rate plan.

Search results may be a second or two stale; that is acceptable because the booking transaction re-checks against the database. The UI should handle "just sold out" gracefully.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Hotel reservation: scaled design",
  "nodes": [
    { "id": "guest", "type": "client", "label": "Guest App / Web", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN (images, pages)", "x": 1, "y": 1 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "search", "type": "service", "label": "Search API (xN)", "x": 3, "y": 1 },
    { "id": "idx", "type": "search", "label": "Search Index", "x": 5, "y": 0 },
    { "id": "cache", "type": "cache", "label": "Availability Cache", "x": 5, "y": 2 },
    { "id": "resv", "type": "service", "label": "Reservation API (xN)", "x": 3, "y": 4 },
    { "id": "db", "type": "sql", "label": "Inventory DB shards", "x": 5, "y": 4 },
    { "id": "psp", "type": "external", "label": "Payment Provider", "x": 5, "y": 6 },
    { "id": "replica", "type": "sql", "label": "Read Replicas", "x": 7, "y": 3 },
    { "id": "cdc", "type": "stream", "label": "CDC Stream", "x": 7, "y": 1 },
    { "id": "expiry", "type": "worker", "label": "Hold Expiry Worker", "x": 7, "y": 5 },
    { "id": "channel", "type": "external", "label": "Channel Manager/OTAs", "x": 9, "y": 5 },
    { "id": "bi", "type": "analytics", "label": "Revenue Analytics", "x": 9, "y": 1 }
  ],
  "edges": [
    { "from": "guest", "to": "cdn" },
    { "from": "guest", "to": "lb" },
    { "from": "lb", "to": "search" },
    { "from": "lb", "to": "resv" },
    { "from": "search", "to": "idx" },
    { "from": "search", "to": "cache" },
    { "from": "resv", "to": "db", "label": "by hotel_id" },
    { "from": "resv", "to": "psp" },
    { "from": "db", "to": "replica" },
    { "from": "db", "to": "cdc" },
    { "from": "cdc", "to": "cache", "label": "refresh" },
    { "from": "cdc", "to": "bi" },
    { "from": "cdc", "to": "channel", "label": "inventory sync" },
    { "from": "expiry", "to": "db", "label": "release" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Search traffic.** Searches outnumber bookings 100 to 1. Serve hotel content and photos from a [CDN](#content-delivery-network), hotel metadata from the search index, and availability from the cache, so the primary database sees almost no search load. [Read replicas](#master-slave-replication) back the cache and the guest's "my bookings" page. Updating the cache from a **change data capture** stream rather than from application code avoids dual-write bugs and keeps every consumer (cache, analytics, channel sync) in step ([event-driven architecture](supp:event-driven-architecture)).

**Write scaling.** One primary handles this chain easily. At booking-platform scale, [shard](#sharding) by `hotel_id`: every booking, cancellation and date change touches one hotel's rows, so transactions never span shards. Large hotels are not a problem (a hotel with 10 room types has 10 × 730 = 7,300 inventory rows); uneven popularity is handled by placing shards by load, not just by count.

**Hot inventory.** During a big event thousands of guests try the same few rows. Keep booking transactions very short (no calls to the PSP inside them), use the conditional update so no attempt is wasted on optimistic retries, and if needed put a virtual **waiting room** in front of the booking page to admit guests at a sustainable rate ([rate limiting](supp:rate-limiting)). Queueing requests per hotel through a single worker is another option; it serializes conflicts but adds latency.

**Availability of booking.** Booking requires the primary of the hotel's shard. Use synchronous replication to a standby and automatic [fail-over](#fail-over); during failover, bookings for that shard fail fast with a retryable error while search keeps working from the cache. This is a deliberate choice of consistency over availability for writes ([CAP theorem](#cap-theorem)).

**Selling through other channels.** Hotels also sell through travel agencies and other booking sites via channel managers. Each external sale must decrement the same inventory, otherwise rooms are oversold across channels. Publish inventory changes to channel managers from the CDC stream, accept their bookings through the same reservation transaction, and when synchronization is slow, give each channel a fixed **allotment** of rooms instead of the shared pool.

**Multiple regions.** Guests are global but each hotel's inventory needs one writer. Home each hotel's shard in one region, serve search everywhere from regional caches and replicas, and route booking writes to the home region; a cross-region round trip adds ~100–200 ms, acceptable for a booking ([multi-region](supp:multi-region-and-disaster-recovery)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not a NoSQL store?** A key-value store can do conditional writes per item, but a stay spans several nights; you would need multi-item transactions, which some NoSQL stores offer only with limits, relational databases provide natively, and this data size does not argue against.
* **How is this different from booking concert or cinema seats?** There each seat is a unique item, so you hold specific seats rather than decrement a per-night counter; see [Design a Movie Ticket Booking System](supp:problems/ticket-booking#use-case-user-holds-seats) for that variant.
* **How do you book several room types at once (a family booking)?** Same transaction, more rows; still one hotel, still one shard.
* **What if the payment succeeds after the hold expired?** Try to re-reserve; if the room is gone, refund automatically and apologise; conditional status updates make the race visible instead of silent.
* **Could you use a distributed lock (Redis) per room type?** It adds a second system whose failure modes (expired locks, failover) can still allow double booking; the database's own row locks and constraints are simpler and safer here.
* **How would you implement a waitlist?** Store waitlist entries per room type and date range; on cancellation (from the CDC stream), offer the room to the first matching entry with a short hold.

### Common mistakes

* Modelling bookings per physical room, or checking availability by scanning reservations instead of keeping per-night counters.
* Check-then-write without locking, versioning or a conditional update (lost updates).
* Calling the payment provider inside the database transaction, holding locks for seconds.
* Holds that never expire, slowly leaking inventory.
* Treating overbooking as "no limit" rather than an explicit, enforced `sell_limit`.
* Serving search from the primary database.

## Source(s) and further reading

* [PostgreSQL: explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html)
* [PostgreSQL: transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
* [Optimistic concurrency control](https://en.wikipedia.org/wiki/Optimistic_concurrency_control)
* [Overbooking](https://en.wikipedia.org/wiki/Overbooking)
* [Pattern: Saga](https://microservices.io/patterns/data/saga.html)
* [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency) and [Design a Payment System](supp:problems/payment-system)
