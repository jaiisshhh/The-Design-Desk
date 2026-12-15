# Design a Flight Booking System

*An online travel agency lets travellers search flights across many airlines, compare prices and book a ticket. Unlike a cinema or a hotel booking system, it does **not own the inventory**. Seats and fares live in airline reservation systems, reached through global distribution systems (GDSs) or the airlines' own APIs. Those calls are slow (seconds), rate-limited and often charged per request, and travellers search hundreds of times for every booking they make. The design has to answer most searches from a cache that is allowed to be stale, confirm the real price before anyone pays, hold the seat with the airline, which returns a booking record (PNR), and then take payment and issue the ticket as a saga, without ever double-booking when an airline call times out. Seat holds, payments and expiry for inventory you **do** own are covered in the [movie ticket booking](supp:problems/ticket-booking) and [hotel reservation](supp:problems/hotel-reservation) problems; this one focuses on what changes when someone else owns the seats.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Traveller** searches one-way, round-trip and multi-leg itineraries by airports, dates and passengers, and sees priced results within ~2 seconds
* **Traveller** selects an itinerary; the service **re-prices** it live with the airline and shows the confirmed price, or the change
* **Traveller** enters passenger details; the service holds the seats with each airline involved and receives a booking record (PNR)
* **Traveller** pays; the service issues the tickets; payment and ticketing form a saga, so nobody is charged without a ticket
* **Service** survives airline and GDS timeouts without creating duplicate bookings
* **Traveller** is told about schedule changes and cancellations pushed by airlines, and can view the booking

#### Out of scope

* Building fares from fare rules and routing (we consume priced offers from providers)
* Seat maps, baggage and other extras (a follow-up), check-in, loyalty programmes
* Voluntary changes and refunds, beyond cancelling a booking we could not complete
* Hotels, cars and packages; the airlines' own inventory systems

### Constraints and assumptions

#### State assumptions

All figures are assumptions for this exercise. Real look-to-book ratios and provider prices vary widely and are usually set by contract.

* **50 million searches per day**; peak hour is 3× the average
* Look-to-book ratio **500:1** → 100,000 bookings per day, 1.8 passengers and 2.2 flight segments per booking on average
* A route is served by ~**4 providers** (GDSs and airline direct APIs); a live search call takes **1–5 seconds**
* Our provider contracts allow **1,000 calls per second** in total and charge about **$0.001 per search call**
* 5% of searches lead to a selection and a re-price call; a re-price touches **1.5 providers** on average (separate-ticket itineraries need more than one)
* ~**2 million** distinct query keys (route, dates, cabin, passenger mix) are live in the cache at any time
* A result page is ~100 KB compressed; a cached result set for one query ~50 KB compressed
* Booking record with passengers and segments ~10 KB

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Searches: 50,000,000 / 86,400 ≈ **579 per second**; peak ≈ **1,740 per second**
* If every search went to the providers live:
    * 579 × 4 ≈ **2,300 calls per second** on average, ~6,900 at peak, **7 times** the contracted quota
    * 2,300 × 86,400 ≈ 200 million calls per day × $0.001 ≈ **$200,000 per day**
* With a **90% cache hit ratio**: ~230 calls per second on average, ~690 at peak (inside quota), ~$20,000 per day
* Re-prices: 50 million × 5% = 2.5 million per day ≈ **29 per second**; × 1.5 providers ≈ ~45 provider calls per second
* Bookings: 100,000 / 86,400 ≈ **1.2 per second** (peak ~3.5); with hold, ticketing and status checks ≈ 5 calls each → ~6 calls per second
* Storage
    * Bookings: 100,000 × 10 KB = **1 GB per day** → ~365 GB per year
    * Fare cache: ~2 million live query keys × 50 KB ≈ **100 GB**, fits a modest cache cluster
    * Search and price logs (for tuning the cache): 50 million × 1 KB = 50 GB per day
* Bandwidth: 579 × 100 KB ≈ **58 MB/s** on average, ~174 MB/s at peak

The booking path is tiny. The hard parts are **search economics** (the cache decides both latency and cost) and **correctness against an external system** that can time out mid-booking.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Flight booking: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Web / Mobile App", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "search", "type": "service", "label": "Search Service", "x": 3, "y": 1 },
    { "id": "booking", "type": "service", "label": "Booking Orchestrator", "x": 3, "y": 5 },
    { "id": "cache", "type": "cache", "label": "Fare Cache", "x": 5, "y": 0 },
    { "id": "gw", "type": "service", "label": "Provider Gateway", "x": 6, "y": 3 },
    { "id": "gds", "type": "external", "label": "GDS", "x": 8, "y": 2 },
    { "id": "air", "type": "external", "label": "Airline APIs", "x": 8, "y": 4 },
    { "id": "bookdb", "type": "sql", "label": "Bookings DB", "x": 5, "y": 6 },
    { "id": "psp", "type": "external", "label": "Payment Provider", "x": 3, "y": 7 },
    { "id": "changes", "type": "worker", "label": "Schedule-change Worker", "x": 8, "y": 6 },
    { "id": "notify", "type": "service", "label": "Notifications", "x": 7, "y": 7 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "search", "label": "search" },
    { "from": "lb", "to": "booking", "label": "price, book" },
    { "from": "search", "to": "cache" },
    { "from": "search", "to": "gw", "label": "on miss" },
    { "from": "booking", "to": "gw", "label": "hold, ticket" },
    { "from": "gw", "to": "gds" },
    { "from": "gw", "to": "air" },
    { "from": "booking", "to": "bookdb" },
    { "from": "booking", "to": "psp", "label": "authorize" },
    { "from": "air", "to": "changes", "label": "schedule change" },
    { "from": "changes", "to": "bookdb", "label": "find bookings" },
    { "from": "changes", "to": "notify" }
  ]
}
```

* The **Search Service** answers from the **Fare Cache** when it can and asks the providers only on a miss.
* The **Provider Gateway** is the only component that talks to providers. It hides each protocol behind one internal interface (search, price, hold, ticket, retrieve, cancel), enforces **quotas** and logs every call. Airline direct APIs increasingly follow IATA's NDC standard, which returns an airline *order* (OrderCreate/OrderView) instead of a GDS PNR. The gateway maps both to a booking part with a provider reference and a ticketing or payment deadline.
* The **Booking Orchestrator** re-prices the selection, holds seats, authorizes payment and issues tickets as a saga, recording every step in the **Bookings DB** (a relational database: few writes, strong consistency).
* A **Schedule-change Worker** turns airline change messages into updates on affected bookings and notifications to travellers.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Traveller searches for flights

**The cache key** is the normalized query: origin, destination, dates, cabin, and a passenger-mix bucket (counts by passenger type: adults, children and infants are priced differently, and availability for 1 seat differs from availability for 6). A round trip is cached as a round trip, because round-trip fares are often not the sum of two one-way fares. The value is the compressed list of priced itineraries, with the time it was fetched.

**Staleness is a dial, not a bug.** Prices change when airlines adjust fares and when cheap fare classes sell out, and they change faster close to departure. The TTL therefore depends on how far away the departure is and on how often this route's price changes. We estimate the second number from re-pricing (below): each re-price compares the live price with the cached one and records how old the cached entry was. Counting changes **per second of cache age** gives a rate that does not depend on the TTL in force. The obvious alternative, the share of re-prices that found a different price, does: a shorter TTL means younger entries and fewer surprises, which lengthens the TTL again, so the TTL oscillates.

```python
import math


def fare_ttl_seconds(days_to_departure: int, changes: int, exposure_s: float) -> int:
    """changes / exposure_s estimates how often this route's price changes (per second of
    cache age), measured at re-price time (exposure_s = sum of cache ages at re-price).
    Pick the TTL so P(change within TTL) ~= target, assuming changes arrive at random."""
    cap = 5 * 60 if days_to_departure <= 3 else 30 * 60 if days_to_departure <= 30 else 6 * 3600
    target = 0.05                        # aim for under 5% surprises at re-price time
    if changes == 0 or exposure_s <= 0:
        return cap
    rate = changes / exposure_s
    return max(60, min(cap, int(-math.log(1 - target) / rate)))


def cache_decision(age_s: float, ttl_s: int) -> str:
    if age_s < ttl_s:
        return "serve"
    if age_s < 2 * ttl_s:
        return "serve_and_refresh"       # stale-while-revalidate, refresh within quota
    return "fetch_live"


assert fare_ttl_seconds(10, 0, 0) == 30 * 60                    # no data yet: the cap
assert fare_ttl_seconds(10, 10, 100_000) == 512                 # one change per ~2.8 hours of age
assert fare_ttl_seconds(10, 10, 100_000) == fare_ttl_seconds(10, 40, 400_000)  # same rate, same TTL
assert fare_ttl_seconds(2, 100, 1_000) == 60                    # very volatile: the floor
assert fare_ttl_seconds(90, 1, 10_000_000) == 6 * 3600          # stable far-out fare: the cap
assert cache_decision(100, 512) == "serve" and cache_decision(600, 512) == "serve_and_refresh"
```

With 10 changes over 100,000 seconds of cache age, the rate is one change per 10,000 seconds, and −ln(0.95) × 10,000 ≈ 512 seconds keeps the chance of a change within the TTL near 5%. The caps per departure window are assumptions to tune with data, not industry constants. `serve_and_refresh` hands out entries up to twice the TTL old, which roughly doubles the chance of a surprise for those requests: count the stale-while-revalidate window in the budget, or lower the target. On a miss:

1. **Coalesce**: if a fetch for the same key is already in flight, wait for it instead of calling the providers again ("single flight"). A popular route searched 100 times in one second costs one provider call per provider.
2. **Fan out** to the providers that serve this route (a route-to-provider table), each with a timeout budget of ~3 seconds.
3. **Stream partial results**: return what is ready, and let the client poll or keep a stream open for the rest ([real-time communication](supp:real-time-communication)). A slow provider delays only its own results.
4. **Merge and deduplicate**: the same flights may come back from a GDS and from the airline's own API at different prices; keep the cheapest priced offer per flight combination **and fare brand** (a basic fare without a bag and a flexible fare on the same flights are different products).

Results always say "price as of a few minutes ago". The traveller pays only a re-confirmed price.

### Use case: Traveller selects an itinerary and it is re-priced

```text
POST /v1/offers/price
{ "itinerary": [ {"carrier": "XY", "flight": "123", "date": "2027-03-04", "class": "Q"}, ... ],
  "passengers": [{"type": "ADT"}, {"type": "ADT"}] }
→ 200 { "offer_id": "of_9d2…", "total_cents": 41280, "currency": "EUR",
        "previous_total_cents": 39800, "expires_at": "2027-01-10T12:20:00Z", "fare_rules": {…} }
```

The gateway asks the provider to price **this exact itinerary**: the flight numbers, booking classes and passengers. The answer is authoritative for a short time. We store it as a **priced offer** with an expiry, and booking refers to the `offer_id`, never to a cached price. If the price rose or the class is no longer available, the traveller sees the difference and confirms, or picks another option. Every re-price result also goes to the price-change statistics that tune the TTLs above.

### Use case: The service holds seats and receives a PNR

```sql
CREATE TABLE bookings (
  booking_id          UUID PRIMARY KEY,
  user_id             BIGINT       NOT NULL,
  idempotency_key     VARCHAR(64)  NOT NULL,
  offer_id            VARCHAR(64)  NOT NULL,
  status              VARCHAR(20)  NOT NULL,  -- PENDING, HELD, PAYMENT_AUTHORIZED, TICKETED, CONFIRMED, FAILED
  total_cents         BIGINT       NOT NULL,
  currency            CHAR(3)      NOT NULL,
  ticketing_deadline  TIMESTAMPTZ,            -- earliest deadline over all parts
  UNIQUE (user_id, idempotency_key)
);
CREATE TABLE booking_parts (                  -- one airline reservation (PNR) per part
  booking_id   UUID        NOT NULL,
  part_no      SMALLINT    NOT NULL,
  provider     VARCHAR(16) NOT NULL,          -- which GDS or airline API
  our_ref      VARCHAR(32) NOT NULL UNIQUE,   -- sent with the request and stored in the reservation
  pnr_locator  VARCHAR(8),
  status       VARCHAR(12) NOT NULL,          -- NEW, ATTEMPTED, HELD, TICKETED, CANCELLED, VOIDED
  owner        VARCHAR(64),                   -- orchestrator instance that claimed the part
  PRIMARY KEY (booking_id, part_no)
);
CREATE TABLE segments (
  booking_id UUID, part_no SMALLINT, seg_no SMALLINT,
  carrier CHAR(2), flight_no VARCHAR(5), dep_airport CHAR(3), arr_airport CHAR(3),
  dep_time TIMESTAMPTZ, arr_time TIMESTAMPTZ, booking_class CHAR(1),
  PRIMARY KEY (booking_id, part_no, seg_no)
);
CREATE INDEX segments_by_flight ON segments (carrier, flight_no, dep_time);  -- schedule changes
```

Passenger names, documents and contact details live in a separate, encrypted table with restricted access.

**What a hold is.** The provider creates a reservation in the airline's system and returns a **record locator**, the short code travellers know as their booking reference. A PNR carries the passenger names, contact details, the itinerary, and ticketing information: either a ticket number or a **ticketing time limit**, an element of the record ([Passenger name record](https://en.wikipedia.org/wiki/Passenger_name_record)). Airlines commonly cancel unticketed reservations after that limit. We store that deadline and set a durable timer on it (as in the [job scheduler](supp:problems/job-scheduler)), so a stuck booking is either ticketed or cancelled before the airline cancels it for us.

### Use case: Traveller pays and tickets are issued (the saga)

A PNR alone is not a confirmed trip: the **ticket** is what the traveller flies on. Payment and ticketing span our database, an external payment provider and one or more airlines, so they run as an orchestrated saga ([sagas](supp:distributed-transactions-and-idempotency#sagas)).

| Step | Action | Compensation if a later step fails |
|---|---|---|
| 1 | Create the booking `PENDING` for the accepted `offer_id` (idempotent on `(user_id, idempotency_key)`) | Mark `FAILED` |
| 2 | Hold each part with its provider → PNR, status `HELD` | Cancel the PNR |
| 3 | **Authorize** the card for the total (no capture yet) | Void the authorization |
| 4 | Issue the tickets for each part → `TICKETED` | Void the tickets (see below) |
| 5 | **Capture** the payment; booking `CONFIRMED`; send the itinerary | If capture definitely fails: void the tickets inside the void window, cancel the PNRs, release the authorization; after the window, recover through the refund rules |

* **Hold before charging.** Seats are the scarce resource, and a hold is cheap to cancel. Authorizing before ticketing and capturing only after it means we never take money for a trip we could not ticket.
* **Who charges the card depends on the commercial model.** Sometimes the agency charges the traveller; sometimes the airline is the merchant and the card details are passed along at ticketing. The saga keeps the same shape either way; only step 3 moves.
* **Ticketing is the point of no return.** Airlines and agencies typically allow a newly issued ticket to be voided only within a short window, under the provider's rules. After that, undoing means a refund under the fare rules. So ticketing is the last risky step. Capture right after ticketing, inside the void window, so a failed capture can still be voided.

Each step and its result is a row in the Bookings DB, written before the next step starts, so a crashed orchestrator resumes where it left off ([outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox)).

### Use case: Multi-leg itineraries

A trip made of several flights is either:

* **One ticket**: one fare, **one PNR** with one provider; holding and ticketing are all-or-nothing. The simple case.
* **Several tickets**: separate fares, possibly from different providers, combined because they are cheaper. Each is a **booking part** with its own PNR, held one after another. If part 2 fails to hold, part 1 is cancelled; if part 2 fails to **ticket** after part 1 was ticketed, we void part 1 while that is still possible, or offer an alternative for part 2.

Two practical rules for separate tickets: hold the scarcest or most volatile part first (it is the most likely to fail), and tell travellers that the airlines usually will not protect a missed connection between separate tickets.

### Use case: An airline call times out without double-booking

This is where an outsourced inventory hurts most. A "create reservation" call that times out may have **succeeded**. Retrying blindly can create a **second PNR for the same passengers on the same flight**, a duplicate that airlines object to and that may get both reservations cancelled. The rules:

1. **Write ahead.** Before calling, mark the part `ATTEMPTED`.
2. **Send our own reference** (`our_ref`) with the request, in whatever field the provider stores and lets us search by. If the provider supports idempotency keys, use one.
3. **After a timeout, look before you retry.** Search the provider for a reservation with our reference. If it exists, adopt it; only if it does not exist, create it again.
4. **Reconcile.** A background job regularly lists the reservations held under our agency credentials and matches them with `booking_parts` by `our_ref`. Any reservation that belongs to no live booking, a duplicate or an abandoned attempt, is cancelled before its ticketing time limit.

```python
class ProviderTimeout(Exception):
    """No answer in time: the airline may or may not have created the reservation."""


def hold_part(part, provider) -> str:
    """Avoid creating a second reservation for this part. Only the orchestrator that owns
    the booking may call this (claim it with a conditional update
    `SET status='ATTEMPTED' WHERE status IN ('NEW','ATTEMPTED') AND owner=:me`); the
    reconciler cancels any duplicate that still slips through.
    `part` is persisted after every status change (not shown)."""
    if part.status == "HELD":
        return part.pnr                          # replay after a crash: already done
    if part.status == "ATTEMPTED":               # an earlier call's outcome is unknown
        pnr = provider.find_by_reference(part.our_ref)
        if pnr is not None:                      # it did succeed: adopt it, create nothing
            part.status, part.pnr = "HELD", pnr
            return pnr
    part.status = "ATTEMPTED"                    # written ahead of the call
    pnr = provider.create_reservation(part.itinerary, part.passengers,
                                      reference=part.our_ref)  # may raise ProviderTimeout
    part.status, part.pnr = "HELD", pnr
    return pnr
```

Provider search indexes can lag behind writes, so "not found" right after a timeout is not proof; wait a short delay before searching, and rely on the reconciler for the rare duplicate that slips through. **Ticketing follows the same rule, more strictly**: a duplicate ticket means paying the airline twice, or charging the traveller twice when the airline is the merchant, so after a ticketing timeout the orchestrator retrieves the PNR and checks for ticket numbers before it ever re-issues. The same applies to payment ([idempotency](supp:distributed-transactions-and-idempotency#idempotency), [timeouts and retries](supp:resilience-patterns#retries-with-exponential-backoff-and-jitter)).

### Use case: Airlines push schedule changes

Airlines retime, renumber and cancel flights, and the change reaches us as messages from the GDS or the airline API, or as a changed PNR the next time we retrieve it. The gateway normalizes these into events: `{provider, message_id, carrier, flight, date, change: retimed | cancelled | equipment, new_times}`.

1. **Deduplicate** by `(provider, message_id)`; providers redeliver.
2. **Find affected bookings** with the `segments_by_flight` index.
3. **Re-check the itinerary**: is the connection now shorter than the minimum connection time at that airport, or does a flight now leave before the previous one lands?
4. **Classify and act**: a minor retime is updated and the traveller notified; a broken connection or a cancellation creates a task to offer alternatives or a refund under the airline's rules.
5. **Notify** through the [notification system](supp:problems/notification-system) (email, push), idempotently per booking and change.

For providers that do not push, a poller retrieves PNRs with departures in the coming days, more often as departure approaches, and diffs them against our copy.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Flight booking: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Web / Mobile App", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "LB + Bot Limits", "x": 1, "y": 3 },
    { "id": "search", "type": "service", "label": "Search (xN)", "x": 3, "y": 1 },
    { "id": "cache", "type": "cache", "label": "Fare Cache Cluster", "x": 5, "y": 0 },
    { "id": "refresh", "type": "worker", "label": "Cache Refresher", "x": 5, "y": 2 },
    { "id": "stats", "type": "analytics", "label": "Price-change Stats", "x": 7, "y": 1 },
    { "id": "gw", "type": "service", "label": "Gateway + Quotas", "x": 7, "y": 3 },
    { "id": "gds", "type": "external", "label": "GDS", "x": 9, "y": 2 },
    { "id": "air", "type": "external", "label": "Airline APIs", "x": 9, "y": 4 },
    { "id": "booking", "type": "service", "label": "Booking Orchestrator", "x": 3, "y": 5 },
    { "id": "timers", "type": "scheduler", "label": "Deadline Timers", "x": 5, "y": 4 },
    { "id": "bookdb", "type": "sql", "label": "Bookings DB", "x": 5, "y": 6 },
    { "id": "recon", "type": "worker", "label": "PNR Reconciler", "x": 7, "y": 6 },
    { "id": "psp", "type": "external", "label": "Payment Provider", "x": 3, "y": 7 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "search" },
    { "from": "lb", "to": "booking" },
    { "from": "search", "to": "cache" },
    { "from": "search", "to": "gw", "label": "miss, coalesced" },
    { "from": "refresh", "to": "cache", "label": "warm" },
    { "from": "refresh", "to": "gw", "label": "popular routes" },
    { "from": "gw", "to": "gds" },
    { "from": "gw", "to": "air" },
    { "from": "gw", "to": "stats", "label": "price diffs" },
    { "from": "stats", "to": "refresh", "label": "TTL per route" },
    { "from": "booking", "to": "gw", "label": "reserved quota" },
    { "from": "timers", "to": "booking", "label": "ticket deadline" },
    { "from": "booking", "to": "bookdb" },
    { "from": "booking", "to": "psp", "label": "authorize" },
    { "from": "recon", "to": "gw", "label": "list PNRs" },
    { "from": "recon", "to": "bookdb", "label": "match" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat.

**1. Provider quota and cost.** The provider budget, not our servers, is the scarce resource.

* **Shard the fare cache** by query key across a cluster ([distributed caching](supp:topics/distributed-caching)). With ~100 GB of entries, a few nodes with replicas suffice.
* **Spend the budget deliberately.** A central limiter keeps a token bucket per provider and per call type ([token bucket](supp:rate-limiting#token-bucket)). Live searches on misses, background refreshes of popular routes, and booking calls draw from **separate pools**.
* **Bulkhead the booking path.** Re-price, hold and ticketing calls get a reserved slice of every provider's quota, so a search spike can never block a traveller who is paying ([bulkheads](supp:resilience-patterns#bulkheads)).
* **Warm the cache in quiet hours.** The refresher re-fetches the most-searched routes and dates before they expire, at night, when quota is idle.

**2. Slow or failing providers.** Every provider call has a timeout and a **circuit breaker** ([circuit breakers](supp:resilience-patterns#circuit-breakers)). When one GDS is down, search serves cached or partial results from the others and says so; booking parts on that provider fail fast with a clear message, instead of piling up threads waiting on it.

**3. Look-to-book and scrapers.** A high look-to-book ratio is normal for travel. Automated scraping makes it much worse, and every miss costs money. Rate-limit per client and per IP at the edge, serve anonymous or suspicious traffic only from the cache, and never let an unauthenticated burst trigger live provider calls ([rate limiting](supp:rate-limiting)).

**4. Search tier.** Search servers are stateless. Single-flight is per server, so the cache also holds a short "fetch in progress" marker to coalesce across servers ([cache stampedes](supp:cache-eviction-and-failures#failure-mode-1-cache-stampede-thundering-herd)). Search and price logs feed the per-route change rates used by the TTL function ([batch and stream processing](supp:batch-and-stream-processing)).

**5. Booking correctness over availability.** About one booking per second fits one relational primary with a synchronous standby and automatic [fail-over](#fail-over); bookings pause briefly during a failover while search keeps working ([CAP theorem](#cap-theorem)). Deadline timers and the reconciler ensure no reservation is forgotten while the orchestrator was down.

**6. Multiple regions.** Serve search from regional caches; send bookings to one home region ([multi-region](supp:multi-region-and-disaster-recovery)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not hold seats as soon as a traveller selects a flight?** Holds are real airline reservations that must be cancelled if abandoned; hold once passenger details are entered.
* **How would you add seat selection and bags?** As extra priced items on the offer, added to the PNR before ticketing and paid in the same saga.
* **What if the price changes between re-price and ticketing?** The priced offer has an expiry; if it lapsed, re-price again and ask the traveller to confirm any increase before charging.
* **How do you show a "low fare calendar" for a whole month?** Precompute it from cached results and cheap bulk or calendar-style provider queries where contracts allow; label it indicative.
* **Could you cache availability per flight instead of per search?** Per-flight seat counts by fare class can be combined into many searches, but they are harder to keep fresh and still need re-pricing; per-query caching is simpler to start with.
* **How do you handle an involuntary cancellation by the airline?** The schedule-change pipeline marks the segment cancelled, notifies the traveller and opens a rebooking or refund task under the airline's rules.

### Common mistakes

* Querying the airlines live on every search, ignoring quotas, cost and latency.
* Booking at the cached search price instead of re-pricing the exact itinerary first.
* Retrying a timed-out "create reservation" or "issue ticket" call blindly, creating duplicate PNRs or tickets.
* Charging the card before the ticket is issued, with no compensation path.
* Letting search traffic consume the provider quota that bookings need.
* Ignoring the ticketing time limit, so held reservations silently expire.

## Source(s) and further reading

* [Passenger name record (Wikipedia)](https://en.wikipedia.org/wiki/Passenger_name_record)
* [Global distribution system (Wikipedia)](https://en.wikipedia.org/wiki/Global_distribution_system)
* [IATA: Distribution with Offers & Orders (NDC)](https://www.iata.org/en/programs/airline-distribution/retailing/ndc/)
* [Electronic ticket (Wikipedia)](https://en.wikipedia.org/wiki/Electronic_ticket)
* [Making retries safe with idempotent APIs (Amazon Builders' Library)](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/)
* [Pattern: Saga (microservices.io)](https://microservices.io/patterns/data/saga.html)
* [Design a Movie Ticket Booking System](supp:problems/ticket-booking), [Design a Hotel Reservation System](supp:problems/hotel-reservation) and [Resilience patterns](supp:resilience-patterns)
