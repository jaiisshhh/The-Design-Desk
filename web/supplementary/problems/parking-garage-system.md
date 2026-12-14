# Design a Parking Garage Reservation System

*A driver heading to a concert wants to know, before leaving home, that a spot near the venue will be waiting from 18:00 to 23:00 at a known price. Design the backend for a company that sells reservations in thousands of garages: search near a place, reserve a time range without ever selling the same spot twice, take payment exactly once, and let the car through a gate by license plate or QR code, even when the garage is offline. This is the **system design** version of the problem: many garages, a shared backend, data and failure handling. Modelling the objects inside one garage (levels, spots, tickets) is the object-oriented exercise in [Design a Parking Lot](/ood/parking-lot) (also in the low-level design track); we do not repeat it here.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Driver** searches for garages near a location and sees availability and price for a time range
* **Driver** reserves a spot for a time range; **Service** never sells the same capacity twice
* **Driver** pays once, even if the app retries, and can cancel for a refund under the garage's policy
* **Driver** enters and exits through a gate by license-plate recognition or QR code, and gates keep working when the garage is offline
* **Service** charges for overstays at exit
* **Operator** sets prices: hourly rate, daily maximum and event pricing
* **Operator** views occupancy, revenue and no-show reports

#### Out of scope

* The object model of a single garage (see the low-level design pages linked above)
* Monthly permits, valet, EV charging and navigation to the spot
* Building and training the plate-recognition model (we buy a camera that outputs plate strings)
* The internals of the payment provider (see [Design a Payment System](supp:problems/payment-system))

### Constraints and assumptions

#### State assumptions

* **5,000 garages** in one country, **500 spots** each on average (2.5 million spots)
* Operators offer **40%** of spots for reservation (200 reservable spots per garage, 1 million in total); the rest serve drive-up customers
* **500,000 reservations per day**; drivers run **20 searches** per reservation
* Peak traffic is **3×** the daily average; big events concentrate demand on a few garages
* Each spot turns over twice a day, reserved or not, so **5 million visits** and **10 million gate events** (entry plus exit) per day
* Each gate event stores a ~500-byte record and a ~50 KB plate image, the image kept **30 days** for disputes
* A reservation record is ~1 KB, kept **7 years** for accounting
* A gate decides within **1 second** and must keep working through outages of several hours

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Reservations: 500,000 / 86,400 s ≈ **5.8 per second**, peak ≈ **17 per second**
    * ~3 database writes each (hold, payment, confirm): peak ≈ **50 writes per second**
* Searches: 500,000 × 20 = 10 million per day; 10 million / 86,400 s ≈ **116 per second**, peak ≈ **350 per second**
* Gate events: 10 million / 86,400 s ≈ **116 per second** across the country, peak ≈ 350 per second
    * Per garage: 10 million / 5,000 = **2,000 events per day**, a few per minute normally, 10–20 per minute when an event garage empties
* Storage
    * Reservations: 500,000 × 1 KB = **0.5 GB per day** ≈ 183 GB per year ≈ 1.3 TB over 7 years
    * Gate event records: 10 million × 500 B = **5 GB per day** ≈ 1.8 TB per year
    * Plate images: 10 million × 50 KB = **500 GB per day**; × 30 days ≈ **15 TB** kept at any time (object storage)
* Bandwidth
    * Image uploads: 500 GB / 86,400 s ≈ 5.8 MB/s ≈ **46 Mbps** in total, or 100 MB per garage per day
    * Search responses at ~20 KB each: 350 × 20 KB ≈ **7 MB/s** at peak
* Local data at a gate: about 200 reservable units × ~0.5 reservations per unit per day (500,000 / 1 million) × 2 days ahead ≈ 200 reservations, under 1 MB

These rates fit one relational database. The interesting problems are **correctness** (no double booking or double charge) and **gates that work offline**, not scale.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Parking reservations: high-level design",
  "nodes": [
    { "id": "driver", "type": "client", "label": "Driver App", "x": 0, "y": 2 },
    { "id": "gw", "type": "lb", "label": "API Gateway", "x": 1, "y": 2 },
    { "id": "search", "type": "service", "label": "Search Service", "x": 3, "y": 0 },
    { "id": "geo", "type": "cache", "label": "Garage Geo Index", "x": 5, "y": 0 },
    { "id": "res", "type": "service", "label": "Reservation Service", "x": 3, "y": 2 },
    { "id": "db", "type": "sql", "label": "Reservations DB", "x": 5, "y": 2 },
    { "id": "pay", "type": "service", "label": "Payment Service", "x": 3, "y": 4 },
    { "id": "psp", "type": "external", "label": "Payment Provider", "x": 3, "y": 6 },
    { "id": "sync", "type": "service", "label": "Gate Sync Service", "x": 7, "y": 2 },
    { "id": "edge", "type": "worker", "label": "Garage Edge Box", "x": 8, "y": 4 },
    { "id": "gates", "type": "client", "label": "Gates & Cameras", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "driver", "to": "gw" },
    { "from": "gw", "to": "search" },
    { "from": "search", "to": "geo" },
    { "from": "gw", "to": "res" },
    { "from": "res", "to": "db", "label": "hold / confirm" },
    { "from": "res", "to": "pay" },
    { "from": "pay", "to": "psp", "label": "idempotent charge" },
    { "from": "db", "to": "sync", "label": "changes" },
    { "from": "sync", "to": "edge", "label": "allowlist" },
    { "from": "edge", "to": "sync", "label": "gate events" },
    { "from": "gates", "to": "edge", "label": "plate / QR" }
  ]
}
```

* The **Search Service** finds garages near a point using a geospatial index and attaches availability and a price quote for the requested time range.
* The **Reservation Service** places a short **hold** on a reservable spot inside a database transaction that cannot double-book, asks the **Payment Service** to charge, and confirms the reservation when the charge succeeds.
* Every garage has a small **edge box**, a computer that controls its gates and cameras. The **Gate Sync Service** pushes it the garage's upcoming reservations and cancellations; the box sends back entry and exit events.
* The gate decides from the edge box's local copy, so a network outage does not trap cars.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Driver searches for garages near a location

5,000 garages fit in memory on every search server; a geohash or quadtree index (or PostGIS on a replica) finds candidates within a radius ([geospatial indexing](supp:geospatial-indexing), [nearby places](supp:problems/nearby-places)).

```
GET /v1/garages?lat=48.137&lng=11.575&radius_m=1500&start=2026-12-20T18:00Z&end=2026-12-20T23:00Z
→ [ { "garage_id": 812, "name": "Arena North", "distance_m": 420,
      "availability": "likely", "quote": { "quote_id": "q_7d…", "total_cents": 1800,
      "currency": "EUR", "expires_at": "2026-12-14T10:15:00Z" } }, … ]
```

The expensive part is **availability for a time range**, not distance. The search servers keep, per garage, the number of free reservable spots in each 15-minute slot for the next few weeks (5,000 garages × 96 slots a day × 28 days ≈ 13 million small counters, well under 1 GB), kept current from the change stream (a materialized view; compare [cache-aside](#cache-aside)). For a range they take the minimum free count across its slots. That number is a fast, slightly stale estimate, so the app shows "likely available"; the booking transaction below is the authority.

**Pricing.** Each garage has price rules in the database: an hourly rate, a daily maximum, time-of-day rates, and event overrides ("€25 flat from 16:00 on 20 December"). The quote engine evaluates the rules for the range, then returns a **quote** with an id and a short expiry. The reservation request carries the `quote_id`, so the driver pays the price they saw, and the server re-checks the quote rather than trusting a price sent by the client. Occupancy-based pricing (raise prices as free capacity falls) is an extension of the same rules.

### Use case: Driver reserves a spot for a time range without double-booking

**What is sold.** Most reservation garages promise "a spot in this garage", not spot B-17. We model each garage's reservable capacity as numbered **reservable units** (virtual spots: unit 1 to 200). A reservation occupies one unit for the half-open interval `[start, end)`. The operator keeps units below the number of physical spots, leaving a buffer for early arrivals and overstays.

Two intervals overlap exactly when each starts before the other ends: `a.start < b.end AND b.start < a.end`. Because the intervals are half-open, a stay ending at 18:00 does not conflict with one starting at 18:00.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;     -- lets GiST index plain equality columns

CREATE TABLE reservations (
  reservation_id  UUID        PRIMARY KEY,     -- generated by the app: retries are idempotent
  garage_id       BIGINT      NOT NULL,
  unit_no         INT         NOT NULL,
  user_id         BIGINT      NOT NULL,
  plate           VARCHAR(16),                 -- normalized: upper case, no spaces or dashes
  during          TSTZRANGE   NOT NULL,        -- [start, end)
  status          VARCHAR(12) NOT NULL,        -- HELD, CONFIRMED, CHECKED_IN, COMPLETED,
                                               -- CANCELLED, EXPIRED
  hold_expires_at TIMESTAMPTZ,
  quote_id        VARCHAR(40) NOT NULL,
  price_cents     INT         NOT NULL,
  currency        CHAR(3)     NOT NULL,
  version         INT         NOT NULL DEFAULT 0,
  -- No two live reservations may hold the same unit for overlapping times.
  CONSTRAINT no_double_booking EXCLUDE USING gist
    (garage_id WITH =, unit_no WITH =, during WITH &&)
    WHERE (status IN ('HELD', 'CONFIRMED', 'CHECKED_IN'))
);
```

The **exclusion constraint** is the key: PostgreSQL rejects any insert whose `(garage_id, unit_no)` matches an existing live row and whose range overlaps it (`&&` is "overlaps"). The constraint is checked against concurrent transactions too, so two requests racing for the same unit cannot both commit, whatever the isolation level.

The booking transaction:

```sql
BEGIN;
-- 1. Release this garage's holds that have timed out (a constraint cannot look at now()).
UPDATE reservations SET status = 'EXPIRED'
 WHERE garage_id = :g AND status = 'HELD' AND hold_expires_at < now();

-- 2. Pick a free unit: best fit = the unit whose previous booking ends closest before :start.
SELECT u.unit_no FROM units u
 WHERE u.garage_id = :g AND u.active
   AND NOT EXISTS (SELECT 1 FROM reservations r
                    WHERE r.garage_id = u.garage_id AND r.unit_no = u.unit_no
                      AND r.status IN ('HELD', 'CONFIRMED', 'CHECKED_IN')
                      AND r.during && tstzrange(:start, :end))
 ORDER BY (SELECT max(upper(r.during)) FROM reservations r
            WHERE r.garage_id = u.garage_id AND r.unit_no = u.unit_no
              AND r.status IN ('HELD', 'CONFIRMED', 'CHECKED_IN')
              AND upper(r.during) <= :start) DESC NULLS LAST
 LIMIT 1;

-- 3. Hold it for 10 minutes while the driver pays.
INSERT INTO reservations (reservation_id, garage_id, unit_no, user_id, plate, during,
                          status, hold_expires_at, quote_id, price_cents, currency)
VALUES (:rid, :g, :unit, :user, :plate, tstzrange(:start, :end),
        'HELD', now() + interval '10 minutes', :quote, :price, :cur)
ON CONFLICT (reservation_id) DO NOTHING;       -- a retried request changes nothing
COMMIT;
```

If another transaction took the unit between steps 2 and 3, the insert fails with an exclusion violation (SQLSTATE `23P01`). In PostgreSQL that error aborts the whole transaction, so the service retries the whole transaction (or wraps the insert in a `SAVEPOINT` and rolls back to it) with the next free unit, or answers "sold out". A sweeper also expires stale holds every minute; step 1 is a safety net. In hot garages, leave expiry to the sweeper (or expire only rows you can lock at once, `... WHERE reservation_id IN (SELECT reservation_id ... FOR UPDATE SKIP LOCKED)`); otherwise every booking locks the same expired rows, and bookings serialize behind each other or deadlock.

**Best fit** packs bookings tightly, which matters because units are fixed per booking: a 12:00–20:00 request can be refused even though, at every moment, some unit is free, because no *single* unit is free for the whole range. Best-fit placement reduces this fragmentation. A later option is to re-pack future, not-yet-started reservations at night, which is safe because drivers never see unit numbers.

Other ways to prevent double-booking, all valid in an interview ([transactions and isolation](supp:topics/transactions-isolation)):

| Approach | How | Trade-off |
|---|---|---|
| Exclusion constraint (above) | The database rejects overlapping live rows | PostgreSQL-specific; simple and race-free |
| Per-garage lock | `SELECT … FROM garages WHERE id = :g FOR UPDATE`, then check and insert | Portable; serializes one garage's bookings (fine at a few per second) |
| `SERIALIZABLE` isolation | Check and insert; the database aborts one of two conflicting transactions | Works in PostgreSQL (SSI), SQL Server and MySQL InnoDB, but not Oracle, whose SERIALIZABLE is snapshot isolation; the app must retry serialization failures |
| Slot counters | One row per garage and 15-minute slot with `reserved <= capacity`; increment every slot in the range | No unit assignment or fragmentation; many rows per long stay, touched in a fixed order to avoid deadlocks |

[Design a Hotel Reservation System](supp:problems/hotel-reservation) uses slot counters, with a night as the slot; parking's arbitrary time ranges suit the interval constraint better.

### Use case: Driver pays exactly once

```
POST /v1/reservations
Idempotency-Key: 3b6f0c2e-…          (= reservation_id, generated by the app)
{ "garage_id": 812, "start": "…", "end": "…", "plate": "M AB 1234", "quote_id": "q_7d…",
  "payment_method": "pm_…" }
→ 201 { "reservation_id": "3b6f0c2e-…", "status": "CONFIRMED", "pass": "eyJ…" }
```

1. The service creates the hold (above). A retried request with the same id finds the existing row and returns its current state instead of booking again.
2. It asks the payment provider to charge, passing `reservation_id` as the provider's **idempotency key**. If the call times out, retrying with the same key cannot create a second charge, because the provider returns the first result ([Stripe's idempotent requests](https://docs.stripe.com/api/idempotent_requests) are one example; see [idempotency](supp:distributed-transactions-and-idempotency#idempotency)).
3. On success (synchronous answer or webhook, whichever comes first) it runs `UPDATE reservations SET status = 'CONFIRMED' WHERE reservation_id = :rid AND status = 'HELD'`. The status condition makes the update safe to repeat.
4. If the charge succeeds *after* the hold expired, the service revives the row rather than inserting it again (the same `reservation_id` would collide with the primary key): `UPDATE reservations SET status = 'CONFIRMED', unit_no = :free_unit WHERE reservation_id = :rid AND status = 'EXPIRED'`, with the unit picked by the booking transaction's best-fit query. The exclusion constraint re-checks the revived row; if no unit is free, the service refunds automatically. A daily reconciliation compares the provider's records with confirmed reservations.

This hold-then-pay sequence is a small saga with compensations: release the hold, refund the charge ([sagas](supp:distributed-transactions-and-idempotency#sagas)). Cancellation sets `CANCELLED` (which frees the unit, because the constraint only covers live statuses) and issues a refund according to the garage's policy, again with an idempotency key.

**Overstays.** At booking the driver's card is saved with the provider. At exit, if the car leaves after `end` plus a grace period, the extra time is priced with the garage's rules and charged with the idempotency key `reservation_id + ":overstay"`, so a repeated exit event cannot charge twice.

### Use case: Driver enters and exits through the gate, online or offline

The confirmation includes a **pass**: a QR code holding a small signed token with a key id, the reservation id, garage id, time window and plate. The edge box can check it **without any network call**:

```python
import base64
import hashlib
import hmac
import json


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def sign_pass(garage_key: bytes, claims: dict) -> str:
    body = _b64(json.dumps(claims, sort_keys=True, separators=(",", ":")).encode())
    tag = hmac.new(garage_key, body.encode(), hashlib.sha256).digest()
    return body + "." + _b64(tag)


def _claims(body: str):
    try:
        claims = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    except ValueError:                            # not base64, not UTF-8 or not JSON
        return None
    return claims if isinstance(claims, dict) else None


def admit(keys, token, garage_id, now, revoked, inside, early_s=900):
    """Gate decision from local data only. keys maps key id -> garage key.
    Returns (open_gate, reason)."""
    body, _, tag = token.partition(".")
    claims = _claims(body)                        # untrusted until the tag checks out
    kid = claims.get("kid") if claims else None
    key = keys.get(kid) if isinstance(kid, str) else None
    if key is None:
        return False, "unknown key"
    expected = _b64(hmac.new(key, body.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(tag.encode(), expected.encode()):
        return False, "bad signature"
    rid = claims["rid"]
    if claims["garage"] != garage_id:
        return False, "wrong garage"
    if rid in revoked:
        return False, "cancelled"
    if rid in inside:
        return False, "already inside"            # anti-passback: one pass, one car
    if not claims["start"] - early_s <= now < claims["end"]:
        return False, "outside time window"
    inside.add(rid)
    return True, rid


if __name__ == "__main__":
    keys = {"k2": b"per-garage secret from the cloud"}
    t = sign_pass(keys["k2"], {"kid": "k2", "rid": "3b6f", "garage": 812,
                               "start": 64_800, "end": 82_800, "plate": "MAB1234"})
    inside, revoked = set(), set()
    assert admit(keys, t, 812, 64_000, revoked, inside) == (True, "3b6f")
    assert admit(keys, t, 812, 64_100, revoked, inside) == (False, "already inside")
    assert admit(keys, t, 999, 64_000, revoked, set())[1] == "wrong garage"
    assert admit(keys, t[:-2] + "xx", 812, 64_000, revoked, set())[1] == "bad signature"
    assert admit(keys, t[:-2] + "éé", 812, 64_000, revoked, set())[1] == "bad signature"
    assert admit({}, t, 812, 64_000, revoked, set())[1] == "unknown key"
    for junk in ("", "garbage", "ünïcödé.☃", "W10.x", "e30.x"):  # W10 = [], e30 = {}
        assert admit(keys, junk, 812, 64_000, revoked, set())[0] is False
```

The plate in the pass is shown to staff at a manual check, or matched against the camera's read when there is one, so a pass copied to another car is caught.

A **license plate** is the hands-free path. The camera reads the plate; the edge box normalizes it and looks it up in its local table of reservations for this garage over the next 48 hours (Step 1: under 1 MB). If the camera's confidence is low or there is no match, the driver scans the QR pass instead; if that fails too, the gate issues a ticket and the driver pays on exit like a drive-up customer.

**Drive-ups must not take reserved capacity.** Units are virtual, so reserved and drive-up cars park in the same physical spots, and the edge box admits a drive-up car only while physically free spots exceed the confirmed reservations due in the next hour plus a small buffer; otherwise the sign shows FULL to drive-ups, while reservation holders still get in.

**Keeping the edge box current.** The Gate Sync Service keeps a persistent connection to each edge box and pushes changes (new, changed and cancelled reservations) as they happen, each with a per-garage sequence number. On reconnect the box asks for "everything after sequence N"; if it has been away too long, it downloads a full snapshot. This is the same cursor-based sync idea as in [the chat system](supp:problems/chat-system#use-case-user-comes-back-online-and-syncs-missed-messages).

**When the network is down:**

* **Entries keep working.** A reservation made during the outage is unknown to the box, but its QR pass is self-verifying, so the car still gets in. Plate-only entry works for reservations synced before the outage.
* **Cancellations made during the outage are not seen.** A driver who cancelled could still enter. The risk is small and bounded by the outage length; the event is reconciled later and charged as a drive-up visit.
* **Exits keep working.** The box knows who is inside and prices overstays from cached rules; the charge is queued.
* **Events are buffered.** Every entry and exit is written to a local append-only log with an id of `(garage_id, gate_id, local_seq)`. On reconnect the box uploads the backlog, and the cloud inserts with `ON CONFLICT DO NOTHING`, so re-sent events are harmless.

The signing key is per garage, so a stolen edge box can forge passes only for its own garage, and the key can be rotated: passes carry a key id (`kid`), and the box keeps the current and previous keys so passes issued before a rotation still open the gate. Asymmetric signatures such as Ed25519 would let the box hold only a public key, removing even that risk; the HMAC version above uses only Python's standard library.

### Use case: Operator views occupancy and revenue

Reservation changes (from the database via change data capture) and gate events flow into an event stream and then into a column-oriented warehouse, partitioned by day ([batch and stream processing](supp:batch-and-stream-processing)). Typical reports: occupancy per garage per hour, revenue by channel, no-show rate (confirmed reservations with no entry), average overstay and search-to-booking conversion. A small stream job also keeps a **live occupancy count** per garage (entries minus exits, corrected nightly by a camera-based count), which feeds drive-up availability signs and the search estimate.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Parking reservations: scaled design",
  "nodes": [
    { "id": "driver", "type": "client", "label": "Driver App", "x": 0, "y": 3 },
    { "id": "gw", "type": "lb", "label": "API Gateway", "x": 1, "y": 3 },
    { "id": "search", "type": "service", "label": "Search + Quotes", "x": 3, "y": 1 },
    { "id": "cache", "type": "cache", "label": "Availability Cache", "x": 5, "y": 0 },
    { "id": "replica", "type": "sql", "label": "Read Replicas", "x": 5, "y": 1 },
    { "id": "res", "type": "service", "label": "Reservation Service", "x": 3, "y": 3 },
    { "id": "db", "type": "sql", "label": "Reservations Primary", "x": 5, "y": 3 },
    { "id": "pay", "type": "service", "label": "Payment Service", "x": 3, "y": 5 },
    { "id": "psp", "type": "external", "label": "Payment Provider", "x": 3, "y": 7 },
    { "id": "stream", "type": "stream", "label": "Event Stream", "x": 6, "y": 5 },
    { "id": "sync", "type": "service", "label": "Gate Sync Service", "x": 7, "y": 3 },
    { "id": "edge", "type": "worker", "label": "Garage Edge Boxes", "x": 9, "y": 3 },
    { "id": "images", "type": "object-store", "label": "Plate Images", "x": 9, "y": 6 },
    { "id": "wh", "type": "analytics", "label": "Analytics Warehouse", "x": 8, "y": 7 }
  ],
  "edges": [
    { "from": "driver", "to": "gw" },
    { "from": "gw", "to": "search" },
    { "from": "search", "to": "cache" },
    { "from": "search", "to": "replica" },
    { "from": "gw", "to": "res" },
    { "from": "res", "to": "db" },
    { "from": "res", "to": "pay" },
    { "from": "pay", "to": "psp" },
    { "from": "db", "to": "replica" },
    { "from": "db", "to": "stream", "label": "CDC" },
    { "from": "stream", "to": "sync" },
    { "from": "sync", "to": "edge", "label": "push changes" },
    { "from": "edge", "to": "images", "label": "uploads" },
    { "from": "stream", "to": "wh" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**1. The database.** At ~50 writes per second at peak, one PostgreSQL primary with a synchronous standby is plenty, and keeping every booking a single-database transaction is what makes the exclusion constraint work. Searches and quotes read from **replicas** and the availability cache ([master-slave replication](#master-slave-replication)). If the company expands to many countries, shard by `garage_id` (or by country): a booking only ever touches one garage, so it stays a single-shard transaction ([sharding](#sharding)).

**2. Hot garages at big events.** When 20,000 people want the 300 units of the garages next to a stadium, the problem is contention, not throughput. Every booking for that garage competes for the same few rows. Mitigations: pick a random unit among the best few (instead of always the first) so concurrent transactions rarely collide; cap retries; put a short [rate limit](supp:rate-limiting) or waiting room in front of event garages, as in [the ticket booking problem](supp:problems/ticket-booking); and stop showing the garage in search once its cached free count reaches zero.

**3. Search freshness.** The availability cache is updated from the event stream within seconds. A stale "likely available" costs a driver one failed booking attempt, never a double booking, because the transaction re-checks.

**4. Gate reliability.** Gates are the only part where an outage is visible on the street. The edge box runs on a UPS with local storage and decides locally; a second box, or a manual override at the barrier, covers hardware failure ([reliability and fault tolerance](supp:topics/reliability-fault-tolerance#failure-domains-and-blast-radius)). Cloud-side, the Gate Sync Service is stateless behind a load balancer; the per-garage sequence numbers live in the database.

**5. Images and event volume.** Edge boxes upload plate images directly to object storage with pre-signed URLs, throttled to the garage's uplink, and the store deletes them after 30 days with a lifecycle rule ([object storage](supp:blob-and-object-storage#storage-classes-and-lifecycle)). Gate event records go to the warehouse, not the reservations database.

**6. Payments.** Provider calls happen outside the database transaction, never while holding locks. Webhooks are verified and processed idempotently, and failed charges retry with backoff ([resilience patterns](supp:resilience-patterns#retries-with-exponential-backoff-and-jitter)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **What if a car is still in the spot when the next reservation starts?** The buffer of unreserved physical spots absorbs it; units are virtual, so the next driver parks elsewhere in the garage, and the overstayer is charged.
* **How would you sell specific spots (for example, EV chargers)?** Add a spot type to units and filter by it; the same exclusion constraint prevents overlap per unit.
* **How do you handle a reservation that is extended while the car is inside?** Treat it as a new range `[old_end, new_end)` on the same unit, booked with the same constraint; if that unit is taken, move the extension to another unit, which is harmless since units are virtual.
* **What about time zones and daylight saving?** Store ranges as UTC timestamps (`TSTZRANGE`), and evaluate price rules in the garage's local time zone.
* **How do you detect no-shows?** A job marks confirmed reservations with no entry event after `start` plus a grace period, frees the rest of the range if the policy allows, and records the no-show for analytics.
* **Why not keep the gate logic in the cloud?** A garage's uplink fails more often than a data center; a cloud round trip adds latency at the barrier, and an outage would trap cars.

### Common mistakes

* Designing classes for spots and levels instead of the distributed system.
* Checking availability and then inserting without a constraint, lock or serializable transaction (a race that double-books).
* Testing overlap with closed intervals, so back-to-back bookings conflict, or with only one of the two comparisons.
* Charging the card without an idempotency key, so a timeout and retry charges twice.
* Making the gate depend on a live API call.
* Treating the cached search availability as the source of truth.

## Source(s) and further reading

* [PostgreSQL: range types and exclusion constraints](https://www.postgresql.org/docs/current/rangetypes.html) and [btree_gist](https://www.postgresql.org/docs/current/btree-gist.html)
* [PostgreSQL: transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
* [Stripe: idempotent requests](https://docs.stripe.com/api/idempotent_requests)
* [Automatic number-plate recognition](https://en.wikipedia.org/wiki/Automatic_number-plate_recognition)
* [RFC 2104: HMAC](https://www.rfc-editor.org/rfc/rfc2104) and [Python hmac module](https://docs.python.org/3/library/hmac.html)
* [Interval scheduling](https://en.wikipedia.org/wiki/Interval_scheduling)
* [Transactions and isolation](supp:topics/transactions-isolation) and [Geospatial indexing](supp:geospatial-indexing)
