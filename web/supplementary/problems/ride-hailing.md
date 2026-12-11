# Design a Ride-Hailing Service (Uber / Lyft)

*A ride-hailing service connects a rider who wants a trip with a nearby driver who is free, in a few seconds, and then keeps both of them updated as the car moves. Three problems make it interesting: a firehose of GPS updates from moving drivers, fast "who is near this point?" queries over that constantly changing data, and a matching step that must never hand the same driver to two riders. Around them sits a trip state machine that has to stay correct even when phones lose signal mid-ride.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Driver** goes online and the app reports the car's location every 4 seconds
* **Rider** sees nearby cars and a fare and pickup-time estimate
* **Rider** requests a ride; **Service** matches the request to a nearby available driver, who accepts or declines within a time limit
* **Rider** watches the assigned driver approach in real time
* **Service** tracks each trip through its lifecycle (assigned, arrived, in progress, completed, cancelled) and charges the rider at the end
* **Service** never assigns one driver to two trips at once
* **Service** has high availability; the system finds and offers a candidate driver within a few seconds (the driver's own response time comes on top)

#### Out of scope

* Surge pricing models, shared rides (pooling), scheduled rides
* Ratings, driver onboarding, fraud detection
* Routing and map-matching internals (we call a maps/ETA service)
* Payment processing internals (we call a payment provider)

### Constraints and assumptions

#### State assumptions

* 1 million drivers online at the daily peak, 500,000 on average
* Drivers send a location update every 4 seconds while online; each update is ~100 bytes
* 20 million trips per day; about 1.5 ride requests per completed trip (cancellations, no driver found)
* Average trip, including the drive to the pickup: 20 minutes
* At peak, 300,000 riders have the app open on the map screen, refreshing nearby cars every 5 seconds
* Peak traffic is 3× the daily average for trips
* Trips and payments need strong consistency; nearby-car positions may be a few seconds stale

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Location updates at peak: 1 million / 4 s = **250,000 writes per second**
    * Average: 500,000 / 4 s = 125,000 per second
    * Ingest at peak: 250,000 × 100 bytes = 25 MB/s — the bytes are small; the write *rate* is the problem
* Location history: 125,000 × 86,400 s ≈ 10.8 billion points per day × 100 bytes ≈ **1.1 TB per day**, ~400 TB per year
* Current locations in memory: 1 million drivers × ~100 bytes ≈ **100 MB** — fits on one machine; we shard for throughput, not size
* Trips: 20 million / 86,400 s ≈ **231 trips per second**, ~700 at peak
    * Ride requests: 1.5 × 231 ≈ 350 per second, ~1,000 at peak
* Concurrent trips: 20 million × 20 minutes / 1,440 minutes per day ≈ **280,000** on average
    * Driver-position pushes to their riders: 280,000 / 4 s ≈ 70,000 per second
* Nearby-car queries: 300,000 / 5 s = **60,000 queries per second** at peak
* Trip records: 20 million × ~2 KB = 40 GB per day, ~15 TB per year

Handy conversion guide:

* 86,400 seconds per day; ~2.5 million seconds per month
* 1 million per day ≈ 11.6 per second

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Ride-hailing: high-level design",
  "nodes": [
    { "id": "driver", "type": "client", "label": "Driver App", "x": 0, "y": 1 },
    { "id": "rider", "type": "client", "label": "Rider App", "x": 0, "y": 5 },
    { "id": "gw", "type": "service", "label": "API & WS Gateway", "x": 2, "y": 3 },
    { "id": "loc", "type": "service", "label": "Location Service", "x": 4, "y": 1 },
    { "id": "geo", "type": "cache", "label": "Geo Index (in-memory)", "x": 6, "y": 1 },
    { "id": "match", "type": "service", "label": "Matching Service", "x": 4, "y": 4 },
    { "id": "trip", "type": "service", "label": "Trip Service", "x": 6, "y": 4 },
    { "id": "db", "type": "sql", "label": "Trips & Drivers DB", "x": 8, "y": 4 },
    { "id": "maps", "type": "external", "label": "Maps / ETA", "x": 6, "y": 6 },
    { "id": "pay", "type": "external", "label": "Payments", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "driver", "to": "gw", "label": "location, accept" },
    { "from": "rider", "to": "gw", "label": "request ride" },
    { "from": "gw", "to": "loc" },
    { "from": "loc", "to": "geo", "label": "update cell" },
    { "from": "gw", "to": "trip", "label": "create trip" },
    { "from": "trip", "to": "match", "label": "find driver" },
    { "from": "match", "to": "geo", "label": "nearby" },
    { "from": "match", "to": "maps", "label": "ETA" },
    { "from": "match", "to": "gw", "label": "offer" },
    { "from": "trip", "to": "db" },
    { "from": "trip", "to": "pay", "label": "charge" }
  ]
}
```

* Both apps keep a persistent connection to the **gateway** (WebSocket, with HTTP for ordinary requests), so the server can push ride offers to drivers and car positions to riders ([real-time communication](supp:real-time-communication)).
* The **Location Service** receives driver pings and updates an in-memory **geo index** that maps map cells to the available drivers inside them.
* The **Trip Service** owns the trip state machine and the durable **trips and drivers database**. On a new request it asks the **Matching Service** for a driver.
* The **Matching Service** queries the geo index for candidates, ranks them by estimated time to pickup from the **maps/ETA service**, and offers the ride to drivers one at a time.
* At trip completion the Trip Service computes the fare and charges the rider through the **payment provider**.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Driver sends location updates

A relational table with an index on `(lat, lon)` cannot absorb 250,000 updates per second, and B-tree indexes on latitude and longitude answer two-dimensional proximity poorly ([geospatial indexing](supp:geospatial-indexing)). We keep **current** positions in memory, bucketed by cell. Here we use geohash precision 6 (cells of about 1.2 km × 0.6 km); hexagonal grids such as [H3](https://h3geo.org/), which Uber open-sourced, are a popular alternative because every neighbour is equidistant.

```text
driver:{driver_id}          -> hash {lat, lon, heading, cell, ts}       TTL 30 s
driver_status:{driver_id}   -> offline | available | offered | on_trip  (no TTL; set on every state change)
cell:{geohash}:available    -> sorted set {driver_id: last_update_ts}   (geohash of length 6 and 5)
```

```python
# r is a Redis client created with decode_responses=True
def on_location(driver_id: str, lat: float, lon: float, ts: float) -> None:
    location_stream.publish({"driver_id": driver_id, "lat": lat, "lon": lon, "ts": ts})
    key = f"driver:{driver_id}"
    prev_cell, prev_ts = r.hmget(key, "cell", "ts")
    if prev_ts is not None and ts <= float(prev_ts):
        return                                   # late, buffered point: history only
    status = r.get(f"driver_status:{driver_id}")
    cell = geohash_encode(lat, lon, precision=6)

    pipe = r.pipeline()
    pipe.hset(key, mapping={"lat": lat, "lon": lon, "cell": cell, "ts": ts})
    pipe.expire(key, 30)                         # silent drivers disappear on their own
    if status == "available":
        for p in (6, 5):                         # index at two cell sizes (length 5 is a prefix of 6)
            old, new = (prev_cell or "")[:p], cell[:p]
            if old and old != new:
                pipe.zrem(f"cell:{old}:available", driver_id)
            pipe.zadd(f"cell:{new}:available", {driver_id: ts})
    pipe.execute()
```

* The driver's status lives in its own key without a TTL, kept up to date by the Trip Service whenever the driver's state changes, so a driver whose position expired during a 30-second tunnel is re-indexed on the next ping.
* Scores in the cell set are timestamps: queries read only recent entries, and a periodic `ZREMRANGEBYSCORE` drops drivers who stopped reporting (app killed, tunnel).
* The cell sets are only a **hint**. A ping racing with a reservation can briefly re-add a driver who was just offered a ride; that costs one failed reservation, because the database (below) is the authority on availability.
* Every update also goes to a **location stream**. Consumers write the history for trip receipts and analytics, and forward positions of drivers who are on a trip to that trip's rider.
* The driver app sends updates over its open connection and buffers them when offline; only the newest position matters for matching, so stale buffered points (older than the stored `ts`) are written to history but not to the index.

### Use case: Rider requests a ride and is matched

```text
POST /v1/rides
Idempotency-Key: 6c0e2a
{"pickup": {"lat": 37.7793, "lon": -122.4193},
 "dropoff": {"lat": 37.6213, "lon": -122.3790}, "product": "standard"}

201 Created
{"trip_id": 90311, "state": "MATCHING", "fare_estimate_cents": 3150, "pickup_eta_s": 240}
```

Matching has three steps: **find** candidates, **rank** them, and **reserve** one safely.

```python
import time

OFFER_TIMEOUT_S = 15
FRESH_S = 30


def nearby_available(lat: float, lon: float, want: int = 10) -> list[str]:
    now = time.time()
    for precision in (6, 5):                     # widen the search if the area is sparse
        drivers = set()
        for cell in nine_cells(lat, lon, precision):   # the cell plus its 8 neighbours
            drivers.update(r.zrangebyscore(f"cell:{cell}:available", now - FRESH_S, "+inf"))
        if len(drivers) >= want:
            break
    return list(drivers)


def match(trip) -> str | None:
    candidates = nearby_available(trip.pickup_lat, trip.pickup_lon)
    etas = eta.batch_seconds([position(d) for d in candidates], trip.pickup)  # one call
    ranked = [d for _, d in sorted(zip(etas, candidates))]
    for driver_id in ranked[:5]:
        if not reserve(driver_id, trip.id):      # atomic; fails if someone else got them
            continue
        reply = offers.send_and_wait(driver_id, trip, timeout_s=OFFER_TIMEOUT_S)
        if reply == "accepted" and assign(driver_id, trip.id):   # one transaction, below
            return driver_id
        release(driver_id, trip.id)              # declined, timed out, or trip cancelled
    return None                                  # caller retries or reports no drivers
```

(`nine_cells` encodes the point plus offsets of one cell in each direction; see the [nearby places problem](supp:problems/nearby-places) for an implementation. It is why `on_location` indexes each driver at two cell sizes: widening to length-5 cells needs length-5 sets to exist.) Straight-line distance is a poor proxy in cities with rivers and one-way streets, so the shortlist is ranked by road ETA, fetched for all candidates in one batched call.

**Never double-book a driver.** Two matchers may pick the same driver for two riders at the same moment. The driver's availability lives in the database, and every change to it is an atomic **compare-and-set**: only one of the two updates can see `state = 'available'`.

```sql
CREATE TABLE drivers (
    driver_id         BIGINT PRIMARY KEY,
    city_id           INT         NOT NULL,
    state             VARCHAR(16) NOT NULL,   -- offline | available | offered | on_trip
    current_trip_id   BIGINT,
    offer_expires_at  TIMESTAMP
);

-- reserve(driver, trip): succeeds for exactly one caller
UPDATE drivers
   SET state = 'offered', current_trip_id = :trip_id,
       offer_expires_at = now() + interval '15 seconds'
 WHERE driver_id = :driver_id
   AND (state = 'available' OR (state = 'offered' AND offer_expires_at < now()));
-- 1 row updated => reserved; 0 rows => someone else has this driver

-- assign(driver, trip): one transaction (drivers and trips share the city's shard)
BEGIN;
UPDATE drivers SET state = 'on_trip', offer_expires_at = NULL
 WHERE driver_id = :driver_id AND state = 'offered'
   AND current_trip_id = :trip_id AND offer_expires_at >= now();
UPDATE trips SET state = 'DRIVER_ASSIGNED', driver_id = :driver_id
 WHERE trip_id = :trip_id AND state = 'MATCHING';
-- ...plus the outbox row for the "driver assigned" event, as in transition() below
COMMIT;            -- if either UPDATE touched 0 rows: ROLLBACK instead, assign() returns False

-- release(driver, trip): undo only our own offer
UPDATE drivers SET state = 'available', current_trip_id = NULL, offer_expires_at = NULL
 WHERE driver_id = :driver_id AND state = 'offered' AND current_trip_id = :trip_id;
```

* An offer that is neither accepted nor declined expires on its own: the `offer_expires_at < now()` clause lets the driver be reserved again, so a crashed matcher cannot lock a driver forever.
* Accepting must move the driver out of `offered` (to `on_trip`); otherwise the offer would quietly "expire" mid-trip and the driver could be reserved for a second rider. An acceptance that arrives after expiry updates 0 rows and the driver is told the offer lapsed. If the rider cancelled meanwhile, the trip update fails and the whole assignment rolls back.
* `release` is conditional on `current_trip_id`, so a slow matcher cannot release a driver who has since been offered someone else's trip. When the trip completes or is cancelled, the driver goes back to `available` the same way.
* Whenever a driver's state leaves `available`, the Trip Service updates `driver_status` and removes them from the cell sets.

### Use case: Trip lifecycle and live tracking

A trip is a **state machine**; every transition is validated and applied with the expected current state as a condition, so concurrent or repeated events (a retry after a dropped connection, a rider cancelling at the same instant the driver taps "arrived") cannot corrupt it.

```text
REQUESTED -> MATCHING -> DRIVER_ASSIGNED -> DRIVER_ARRIVED -> IN_PROGRESS -> COMPLETED -> PAID
                 |              |                 |
                 v              v                 v
            NO_DRIVERS      CANCELLED         CANCELLED
(DRIVER_ASSIGNED -> MATCHING if the driver cancels before pickup)
```

```sql
CREATE TABLE trips (
    trip_id              BIGINT PRIMARY KEY,
    city_id              INT              NOT NULL,
    rider_id             BIGINT           NOT NULL,
    driver_id            BIGINT,
    state                VARCHAR(16)      NOT NULL,
    pickup_lat           DOUBLE PRECISION NOT NULL,
    pickup_lon           DOUBLE PRECISION NOT NULL,
    dropoff_lat          DOUBLE PRECISION,
    dropoff_lon          DOUBLE PRECISION,
    fare_estimate_cents  INT,
    fare_final_cents     INT,
    requested_at         TIMESTAMP        NOT NULL,
    started_at           TIMESTAMP,
    completed_at         TIMESTAMP
);
CREATE INDEX idx_trips_rider  ON trips (rider_id, requested_at);
CREATE INDEX idx_trips_driver ON trips (driver_id, requested_at);
```

```python
ALLOWED = {
    "REQUESTED":       {"MATCHING", "CANCELLED"},
    "MATCHING":        {"DRIVER_ASSIGNED", "NO_DRIVERS", "CANCELLED"},
    "DRIVER_ASSIGNED": {"DRIVER_ARRIVED", "MATCHING", "CANCELLED"},
    "DRIVER_ARRIVED":  {"IN_PROGRESS", "CANCELLED"},
    "IN_PROGRESS":     {"COMPLETED"},
    "COMPLETED":       {"PAID"},
}


def transition(trip_id: int, expected: str, new: str, **fields) -> None:
    if new not in ALLOWED.get(expected, set()):
        raise ValueError(f"illegal transition {expected} -> {new}")
    sets = ", ".join(f"{col} = %s" for col in ("state", *fields))
    with db.transaction() as tx:
        updated = tx.execute(
            f"UPDATE trips SET {sets} WHERE trip_id = %s AND state = %s",
            (new, *fields.values(), trip_id, expected),
        )
        if updated == 0:
            raise ConflictError("trip is no longer in the expected state")
        outbox.add(tx, {"trip_id": trip_id, "event": new})   # published after commit
```

* Events (driver assigned, trip completed) are written to an **outbox** in the same transaction and published afterwards, so notifications and payments never act on a transition that was rolled back ([transactional outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox)).
* On `COMPLETED`, the fare is computed from the recorded route (distance and duration) and the rider is charged with the `trip_id` as the payment idempotency key, so a retried charge cannot bill twice.
* **Live tracking**: while a trip is active, the location-stream consumer publishes the driver's positions on a `trip:{trip_id}` channel that the rider's gateway subscribes to, and the rider app animates the car between updates.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Ride-hailing: scaled design",
  "nodes": [
    { "id": "driver", "type": "client", "label": "Driver App", "x": 0, "y": 1 },
    { "id": "rider", "type": "client", "label": "Rider App", "x": 0, "y": 5 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "gw", "type": "service", "label": "WS Gateways", "x": 2, "y": 3 },
    { "id": "loc", "type": "service", "label": "Location Service", "x": 4, "y": 1 },
    { "id": "geo", "type": "cache", "label": "Geo Index (by city)", "x": 6, "y": 0 },
    { "id": "stream", "type": "stream", "label": "Location Stream", "x": 6, "y": 2 },
    { "id": "hist", "type": "nosql", "label": "Location History", "x": 8, "y": 2 },
    { "id": "match", "type": "service", "label": "Matching (per city)", "x": 4, "y": 4 },
    { "id": "trip", "type": "service", "label": "Trip Service", "x": 6, "y": 4 },
    { "id": "db", "type": "sql", "label": "Trips DB (by city)", "x": 8, "y": 4 },
    { "id": "pubsub", "type": "stream", "label": "Trip Pub/Sub", "x": 3, "y": 6 },
    { "id": "maps", "type": "external", "label": "Maps / ETA", "x": 5, "y": 6 },
    { "id": "pay", "type": "external", "label": "Payment Provider", "x": 8, "y": 6 }
  ],
  "edges": [
    { "from": "driver", "to": "lb" },
    { "from": "rider", "to": "lb" },
    { "from": "lb", "to": "gw" },
    { "from": "gw", "to": "loc", "label": "GPS pings" },
    { "from": "loc", "to": "geo" },
    { "from": "loc", "to": "stream" },
    { "from": "stream", "to": "hist" },
    { "from": "stream", "to": "pubsub", "label": "on-trip drivers" },
    { "from": "pubsub", "to": "gw", "label": "to rider" },
    { "from": "gw", "to": "trip" },
    { "from": "trip", "to": "match" },
    { "from": "match", "to": "geo" },
    { "from": "match", "to": "maps" },
    { "from": "trip", "to": "db" },
    { "from": "trip", "to": "pay" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, profile, fix, repeat.

**1. Location write rate (250,000 per second).** Keep the hot path in memory and append-only:

* [Shard](#sharding) the geo index by **city** (or region). Riders and drivers in one city almost never interact with another city, so nearly every query touches one shard. Queries near a shard boundary [scatter to neighbouring shards](supp:scatter-gather).
* Never write raw pings to the trips database. History goes through the stream into a write-optimized [wide-column store](#wide-column-store) partitioned by `(driver_id, day)`, written in batches.
* The in-memory index is soft state: if a shard restarts, driver statuses are reloaded from the `drivers` table and positions refill within one 4-second update cycle.

**2. Nearby-car queries (60,000 per second).** These tolerate staleness, so serve them from **read replicas** of the city's geo shard, or from a per-cell snapshot refreshed every second. Clients can also cache the response until their next refresh.

**3. Hot spots.** Airports, stadiums after a game and city centres concentrate drivers and requests in a few cells. Use finer cells where density is high (adaptive cell sizes, as with a quadtree — see [geospatial indexing](supp:geospatial-indexing#quadtrees)), cap the candidate list, and model airports as an explicit first-in, first-out driver queue.

**4. Matching contention and quality.** With matchers partitioned by city, conflicting offers are rare and the compare-and-set catches the rest. Greedy "closest driver to each request" is simple but not globally optimal; a common improvement is **batched matching**: collect requests for 1–2 seconds and solve an assignment problem over all requests and drivers in the area (for example with the [Hungarian algorithm](https://en.wikipedia.org/wiki/Hungarian_algorithm)), trading a small delay for shorter average pickups.

**5. Gateways.** About 1 million drivers plus active riders keep persistent connections. Size gateways by connections, register `user → gateway` in a session store, and route pushes through **pub/sub** ([scaling persistent connections](supp:real-time-communication#scaling-persistent-connections)). Clients reconnect with backoff and jitter ([resilience patterns](supp:resilience-patterns)).

**6. Trips database.** Writes are modest (~700 trips per second at peak × ~6 transitions ≈ 4,200 updates per second) but must be strongly consistent. Use a relational database ([RDBMS](#relational-database-management-system-rdbms)) sharded by `city_id`, with a synchronous standby for [fail-over](#fail-over) so an acknowledged trip is never lost. Riders' trip history is read from replicas.

**7. Region failures.** Each city has a home region. If it fails, a standby region takes over; active trips must survive, so the trip state is replicated and drivers' apps keep enough local state (current trip, route) to finish a ride while the backend recovers ([multi-region and disaster recovery](supp:multi-region-and-disaster-recovery)).

**8. Payments.** Charge asynchronously after the trip; a failed charge does not reopen the trip. Use idempotency keys and retries, and treat "trip completed → charge → pay out driver" as a [saga](supp:distributed-transactions-and-idempotency#sagas) with compensations rather than a distributed transaction.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you compute surge pricing?** Stream-process requests and available drivers per cell per minute and derive a multiplier from the demand/supply ratio; show riders the multiplier before they confirm.
* **What if the driver's phone loses signal during the trip?** The app keeps recording GPS locally and uploads the buffered points on reconnect; the fare uses the reconstructed route.
* **How do you avoid flooding one driver with offers?** Exactly one outstanding offer per driver (enforced by the `offered` state), plus per-driver cooldowns after declines.
* **How would you support shared rides?** Matching becomes route insertion: find a car whose current route can absorb the new pickup and drop-off within a detour limit — much harder than nearest-driver search.
* **Why not store locations in the trips SQL database with a spatial index?** It could hold the data, but 250,000 index updates per second for data that is overwritten every 4 seconds wastes a durable store's strengths; in-memory cells are simpler and faster.

### Common mistakes

* Persisting every GPS ping synchronously to a relational database.
* Computing straight-line distance to every driver in the city instead of using cells.
* Picking the closest driver without an atomic reservation, so two riders get the same car — or reserving atomically but never moving the driver out of the "offered" state on acceptance, so the reservation silently expires mid-trip.
* Modelling a trip as a bag of flags instead of an explicit state machine with conditional transitions.
* Ignoring cell boundaries (forgetting the neighbouring cells) and timeouts for unanswered offers.
* Charging the rider synchronously inside the "end trip" request without an idempotency key.

## Source(s) and further reading

* [Geospatial indexing](supp:geospatial-indexing)
* [H3: hexagonal hierarchical geospatial indexing system](https://h3geo.org/)
* [How Uber scales their real-time market platform](http://highscalability.com/blog/2015/9/14/how-uber-scales-their-real-time-market-platform.html) — linked from the primer
* [Uber Engineering Blog](https://eng.uber.com/) — linked from the primer
* [Hungarian algorithm](https://en.wikipedia.org/wiki/Hungarian_algorithm)
* [Finite-state machine](https://en.wikipedia.org/wiki/Finite-state_machine)
