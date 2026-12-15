# Design a Food Delivery Platform (DoorDash)

*A food delivery platform is a three-sided marketplace. Customers order from restaurants' menus, restaurants cook, and independent couriers carry the food. It looks like ride-hailing with a restaurant in the middle, and that middle changes almost everything. The longest and least predictable part of a delivery is often the **kitchen**, not the drive. A courier who arrives too early wastes time at the counter; one who arrives too late lets the food go cold. Dispatch therefore has to predict when food will be ready, time each courier's arrival to it, and carry two orders at once when that does not hurt either customer. All of this happens in a dinner peak that concentrates a large share of the day's orders into two hours, while restaurants reject orders, run out of dishes and couriers drop assignments. Courier location tracking and geo indexing are designed in the [ride-hailing problem](supp:problems/ride-hailing) and the [geospatial indexing lesson](supp:geospatial-indexing); this problem reuses them and focuses on what is different.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Customer** browses restaurants that are open and deliver to their address, and sees menus with current item availability, fees and an ETA
* **Customer** places and pays for an order; the **restaurant** accepts it with a prep-time estimate, or rejects it
* **Service** dispatches couriers, batching orders where it helps, so that each courier reaches the restaurant when the food is ready
* **Customer** sees an ETA built from prep, pickup and travel time, and tracks the order and courier live
* **Restaurant** updates its menu, marks items sold out and pauses new orders when the kitchen is overloaded
* **Service** handles failures: a restaurant rejects or never answers, an item is missing, a courier unassigns
* **Service** copes with the dinner peak by balancing demand and courier supply per area

#### Out of scope

* Courier location ingestion and the geo index ([ride-hailing](supp:problems/ride-hailing#use-case-driver-sends-location-updates))
* Payment processing and payouts to restaurants and couriers ([payment system](supp:problems/payment-system))
* Search ranking, ads and recommendations; ratings; grocery and retail delivery
* Map routing internals (we call a routing/ETA service) and courier onboarding

### Constraints and assumptions

#### State assumptions

All figures are assumptions for this exercise, not statistics about any real platform.

* **10 million orders per day**; **25%** of them arrive in a 2-hour dinner peak
* **500,000** active restaurants; a menu has ~100 items at ~1 KB each; restaurants toggle availability ~20 times per day
* **30 million** daily active customers, each opening ~10 restaurant or menu pages
* A courier spends ~**30 minutes** per single-order trip (to the restaurant, waiting, to the customer); an order lives ~**40 minutes** from placement to delivery
* Couriers send a location update every 4 seconds while online; half of the active orders have a customer watching the tracking screen, updated every 4 seconds
* Order record ~5 KB; ~15 status events of ~200 bytes per order
* Targets: order placement p99 under 500 ms; a restaurant sees a new order within seconds; most deliveries arrive within the quoted ETA range

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Orders: 10,000,000 / 86,400 ≈ **116 per second** on average
    * Dinner peak: 2.5 million / 7,200 s ≈ **347 per second**, three times the average
* Couriers needed at the peak (Little's law, L = λ × W):
    * Unbatched: 347 orders/s × 1,800 s ≈ **625,000 couriers** busy at once
    * If batching averages 1.3 orders per trip without making trips much longer: 625,000 / 1.3 ≈ **480,000**. Every bit of batching is worth tens of thousands of couriers at peak
* Location updates: ≥ 480,000 online couriers / 4 s ≈ **120,000+ per second** (more counting idle couriers), handled by the ride-hailing location pipeline
* Active orders at the peak: 347 × 2,400 s ≈ **833,000**; tracking pushes: 833,000 × 50% / 4 s ≈ **104,000 per second**
* Browsing: 30 million × 10 = 300 million page views per day ≈ 3,500 per second; peak: 75 million / 7,200 s ≈ **10,400 per second**
* Availability toggles: 500,000 × 20 = 10 million per day ≈ 116 per second
* Storage
    * Menus: 500,000 × 100 KB = **50 GB** in total, small enough to cache entirely
    * Orders: 10 million × 5 KB = **50 GB per day** → ~18 TB per year
    * Order events: 10 million × 15 × 200 bytes = **30 GB per day** → ~11 TB per year
* Bandwidth: menu pages 10,400 × 100 KB ≈ **1 GB/s** at peak (images come from a CDN); tracking 104,000 × 200 bytes ≈ 21 MB/s

The order rate itself is modest. The hard parts are **dispatch quality** (it decides how many couriers you need and whether food arrives hot) and the **two-hour peak**.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Food delivery: high-level design",
  "nodes": [
    { "id": "customer", "type": "client", "label": "Customer App", "x": 0, "y": 1 },
    { "id": "rest", "type": "client", "label": "Restaurant Tablet", "x": 0, "y": 4 },
    { "id": "courier", "type": "client", "label": "Courier App", "x": 0, "y": 6 },
    { "id": "gw", "type": "lb", "label": "API / WS Gateway", "x": 1, "y": 4 },
    { "id": "menu", "type": "service", "label": "Menu & Discovery", "x": 3, "y": 0 },
    { "id": "order", "type": "service", "label": "Order Service", "x": 3, "y": 2 },
    { "id": "loc", "type": "service", "label": "Location Service", "x": 3, "y": 6 },
    { "id": "menudb", "type": "nosql", "label": "Menu Store + Cache", "x": 5, "y": 0 },
    { "id": "orderdb", "type": "sql", "label": "Orders DB", "x": 5, "y": 2 },
    { "id": "bus", "type": "stream", "label": "Order Events", "x": 5, "y": 4 },
    { "id": "track", "type": "service", "label": "Tracking Fan-out", "x": 7, "y": 1 },
    { "id": "eta", "type": "service", "label": "ETA & Prep Models", "x": 7, "y": 3 },
    { "id": "dispatch", "type": "service", "label": "Dispatch Service", "x": 7, "y": 5 }
  ],
  "edges": [
    { "from": "customer", "to": "gw" },
    { "from": "rest", "to": "gw" },
    { "from": "courier", "to": "gw" },
    { "from": "gw", "to": "menu", "label": "browse" },
    { "from": "menu", "to": "menudb" },
    { "from": "gw", "to": "order", "label": "place, accept" },
    { "from": "order", "to": "orderdb" },
    { "from": "orderdb", "to": "bus", "label": "outbox" },
    { "from": "gw", "to": "loc", "label": "courier pings" },
    { "from": "loc", "to": "dispatch", "label": "positions" },
    { "from": "bus", "to": "dispatch" },
    { "from": "dispatch", "to": "eta", "label": "prep + travel" },
    { "from": "bus", "to": "track" },
    { "from": "track", "to": "gw", "label": "live updates" }
  ]
}
```

* All three apps keep a persistent connection to the **gateway**, so orders can be pushed to restaurant tablets, offers to couriers and progress to customers ([real-time communication](supp:real-time-communication)).
* **Menu & Discovery** serves restaurant lists and menus from a cache in front of the menu store.
* The **Order Service** owns the order and its state machine. Every change is written with an outbox row and published as an **order event**.
* The **Dispatch Service** owns deliveries: it decides when to dispatch, batches orders and offers them to couriers, using **prep-time and travel-time predictions**. Courier positions come from the **Location Service** described in ride-hailing.
* **Tracking Fan-out** pushes status changes and, after pickup, the courier's position to the customer.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Customer browses restaurants and menus

**Which restaurants can I order from?** A restaurant is listed for an address only if four things are true: the address is inside its **delivery area** (a polygon or radius), it is **open now**, it is **not paused**, and there are **enough couriers nearby** to deliver in a reasonable time. Restaurants hardly move, so the first check uses a static geo index of restaurant locations ([geospatial indexing](supp:geospatial-indexing), as in the [nearby places problem](supp:problems/nearby-places)); the others are cheap filters on cached state.

**Menus change slowly, availability changes fast.** Separate them:

```text
menu:{restaurant_id}:{version}  -> full menu document: categories, items, prices, modifiers   (cached for hours)
avail:{restaurant_id}           -> { sold_out_item_ids: [...], paused: false, prep_load: 0.7 }  (no long cache)
```

The app fetches the versioned menu (cacheable, even at a CDN) and overlays the small availability record. When a restaurant edits its menu, a new version is written and the restaurant's pointer moves to it, so no cache needs invalidating. Marking an item sold out updates only the availability record, which is read-through cached with a TTL of a few seconds. Restaurants connected through their point-of-sale system send the same updates through an integration API.

Availability shown while browsing is a hint. **Order placement re-checks** the items against the current availability and menu version, and rejects a stale cart with a clear message.

### Use case: Customer places an order, and the restaurant accepts or rejects it

The order and the courier's delivery are **separate entities with separate state machines**. Couriers can be reassigned several times without the order changing, and a cancelled order cancels its delivery through an event.

```text
Order:    PLACED -> SENT_TO_RESTAURANT -> ACCEPTED -> PREPARING -> READY -> PICKED_UP -> DELIVERED
            |           |                                                       |
            v           v                                                       v
         FAILED    REJECTED / NO_RESPONSE -> CANCELLED                   DELIVERY_FAILED -> REFUNDED | REMADE
                                                                         (courier lost, customer unreachable)

          (any state before PICKED_UP) -> CANCELLED; after ACCEPTED, the customer is charged
          for food already in preparation, per policy

Delivery: UNASSIGNED -> OFFERED -> ASSIGNED -> AT_RESTAURANT -> PICKED_UP -> AT_CUSTOMER -> DELIVERED
               ^           |           |             |              |             |
               +-----------+-----------+-------------+              +-------------+
           (offer declined or timed out,                                   v
            courier unassigns)                                          FAILED (order -> DELIVERY_FAILED)
```

```sql
CREATE TABLE orders (
  order_id        BIGINT PRIMARY KEY,
  city_id         INT          NOT NULL,             -- shard key: all parties are local
  customer_id     BIGINT       NOT NULL,
  restaurant_id   BIGINT       NOT NULL,
  status          VARCHAR(20)  NOT NULL,
  menu_version    INT          NOT NULL,
  items           JSONB        NOT NULL,
  total_cents     BIGINT       NOT NULL,
  quoted_eta_from TIMESTAMPTZ, quoted_eta_to TIMESTAMPTZ,
  accepted_at     TIMESTAMPTZ,
  predicted_ready_at TIMESTAMPTZ,
  version         INT          NOT NULL DEFAULT 0
);
CREATE TABLE deliveries (
  delivery_id     BIGINT PRIMARY KEY,
  order_id        BIGINT       NOT NULL UNIQUE,
  city_id         INT          NOT NULL,
  courier_id      BIGINT,
  batch_id        BIGINT,                             -- orders carried together
  status          VARCHAR(16)  NOT NULL,
  attempt         INT          NOT NULL DEFAULT 0,    -- incremented on every reassignment
  offer_expires_at TIMESTAMPTZ
);
```

Every transition is a conditional update with an outbox row (`UPDATE orders SET status='ACCEPTED', … WHERE order_id=:id AND status='SENT_TO_RESTAURANT'`), so a duplicate tap on the tablet or a late event cannot move an order backwards ([outbox](supp:distributed-transactions-and-idempotency#the-dual-write-problem-and-the-transactional-outbox)).

The placement flow:

1. `POST /v1/orders` with an `Idempotency-Key`. The service re-checks items, computes the price, and **authorizes** the payment. It is captured at delivery for the final amount, after any adjustments such as a missing item or a changed tip: a lower amount is a partial capture; a higher tip needs overcapture where the processor supports it, or a separate charge.
2. The order is pushed to the restaurant's tablet over its connection, and the tablet **acknowledges receipt** separately from accepting. No receipt within ~30 seconds triggers a retry and a fallback channel (for example an automated phone call); we treat these thresholds as assumptions to tune.
3. The restaurant **accepts** and confirms or adjusts the prep time, or **rejects** it (closed, too busy, out of an item). No answer within a few minutes counts as a rejection.
4. A rejection cancels the order, voids the authorization and tells the customer at once, with similar restaurants suggested.

### Use case: Service dispatches couriers, batching orders and timing arrival

This is the heart of the problem, and the main difference from ride-hailing. A rider wants a car **now**; a food order wants a courier **at the moment the food is ready**.

**Predict when the food will be ready.** The prep-time model uses the restaurant's history (how long similar orders took at this hour), the order size, how many orders the kitchen has open right now, and the restaurant's own estimate as one input. Its training labels come from the gap between acceptance and the courier's pickup, or the tablet's "ready" tap where restaurants use it. Both are noisy, so the model predicts a distribution, not a single number.

**Dispatch late enough, but not too late.** Assigning at order time sends couriers to wait at the counter; assigning too late lets food sit. Each delivery has a **latest dispatch time** = predicted ready time − expected travel time for a nearby courier − a small buffer. Before that time, waiting can only help: more couriers become free, and other orders appear that could share a trip.

**Solve it per area, in rounds.** Every ~15–30 seconds (an assumption), each zone's dispatcher takes the deliveries that are due or nearly due and the couriers who are free or about to be, and:

1. **Forms candidate batches**: orders from the same restaurant (or restaurants next to each other) with ready times close together and drop-offs in the same direction. A batch is acceptable only if no order in it gets more than a few minutes later than it would alone.
2. **Scores every (courier, batch) pair**: lateness of the food (the customer waits, the food cools) costs more than courier idle time at the counter; travel time comes from the ETA service in one batched call.
3. **Matches** couriers to batches to minimize total cost. This is an assignment problem; the [Hungarian algorithm](https://en.wikipedia.org/wiki/Hungarian_algorithm) solves it exactly for small zones, and production systems use optimization solvers or greedy heuristics at scale ([vehicle routing problem](https://en.wikipedia.org/wiki/Vehicle_routing_problem)).
4. **Offers** each batch to its courier, who accepts or declines within a timeout. Reserving a courier is the same atomic compare-and-set as reserving a driver in [ride-hailing](supp:problems/ride-hailing#use-case-rider-requests-a-ride-and-is-matched).

```python
import math
from dataclasses import dataclass

BUFFER_S = 120          # aim to arrive up to 2 minutes before the food is ready
MAX_READY_GAP_S = 300   # batch only orders that are ready within 5 minutes of each other
MAX_BATCH = 2


@dataclass
class Delivery:
    order_id: str
    restaurant: str
    ready_at: float      # predicted time the food is ready (seconds)
    dropoff_area: str    # coarse cell of the customer's address


@dataclass
class Courier:
    courier_id: str
    travel_s: dict       # restaurant -> predicted travel time from the courier's position


def due_for_dispatch(d: Delivery, now: float, typical_travel_s: float) -> bool:
    """Waiting longer would make a typical nearby courier arrive after the food is ready."""
    return now >= d.ready_at - typical_travel_s - BUFFER_S


def make_batches(deliveries: list[Delivery]) -> list[list[Delivery]]:
    """Same restaurant, same drop-off area, ready close together, at most MAX_BATCH orders.
    Sketch only: it omits the check that no order arrives more than a few minutes later
    than it would alone, which needs drop-off travel times."""
    open_batch: dict = {}
    batches = []
    for d in sorted(deliveries, key=lambda d: d.ready_at):
        key = (d.restaurant, d.dropoff_area)
        b = open_batch.get(key)
        if b and len(b) < MAX_BATCH and d.ready_at - b[0].ready_at <= MAX_READY_GAP_S:
            b.append(d)
        else:
            open_batch[key] = [d]
            batches.append(open_batch[key])
    return batches


def assign(batches: list[list[Delivery]], couriers: list[Courier], now: float) -> dict:
    """Greedy matching, cheapest pair first. Late food costs twice as much as an idle courier.
    Simplified: ignores the drop-off leg and the batch's waiting time; the full scorer adds both."""
    pairs = []
    for i, batch in enumerate(batches):
        ready = max(d.ready_at for d in batch)
        for c in couriers:
            travel = c.travel_s.get(batch[0].restaurant, math.inf)
            if travel == math.inf:
                continue                 # no route estimate for this courier: not a candidate
            arrive = now + travel
            cost = 2 * max(0.0, arrive - ready) + max(0.0, ready - arrive)
            pairs.append((cost, i, c.courier_id))
    used_batches, used_couriers, plan = set(), set(), {}
    for cost, i, courier_id in sorted(pairs):
        if i not in used_batches and courier_id not in used_couriers:
            used_batches.add(i)
            used_couriers.add(courier_id)
            plan[courier_id] = [d.order_id for d in batches[i]]
    return plan


orders = [Delivery("o1", "noodles", 960, "cell-a"), Delivery("o2", "noodles", 1100, "cell-a"),
          Delivery("o3", "tacos", 900, "cell-b")]
batches = make_batches(orders)
assert [[d.order_id for d in b] for b in batches] == [["o3"], ["o1", "o2"]]
couriers = [Courier("c1", {"noodles": 360, "tacos": 600}), Courier("c2", {"tacos": 300})]
assert assign(batches, couriers, now=600) == {"c2": ["o3"], "c1": ["o1", "o2"]}
assert assign(batches[1:], couriers[1:], now=600) == {}    # c2 has no estimate for noodles
assert due_for_dispatch(orders[0], now=480, typical_travel_s=360)   # 19:08 for 19:16 food
```

Greedy matching is not optimal, but it is fast and easy to explain; mention the exact alternative and why it may not scale to a dense city zone. Batches here are limited to one restaurant; batching across neighbouring restaurants adds a detour check.

### Use case: Customer sees an ETA and tracks the order

The ETA is a sum of parts, each predicted separately and updated whenever an event arrives:

```text
pickup_at   = max(predicted_ready_at, courier_arrival_at_restaurant + park_and_walk_in) + counter_handoff
delivery_at = pickup_at + travel_to_customer (+ detour for a batched order) + drop-off (stairs, building entry)
```

Example: placed 19:00, accepted 19:01 with a predicted prep of 15 minutes → ready 19:16. The courier is dispatched at 19:08 with a 6-minute ride, arrives 19:14, inside by 19:16, picks up at 19:17 after a 1-minute handoff; 12 minutes of travel and 3 to drop off give **19:32**. Parking and walking in overlap with the wait for the food, which is why they sit inside the `max`. Because every part is uncertain, the app quotes a **range** (19:30–19:40) whose upper end comes from a high percentile, and re-estimates after acceptance, assignment and pickup. Travel times come from the routing engine corrected by a learned model; Uber has described such a hybrid for its arrival times ([DeepETA](https://www.uber.com/blog/deepeta-how-uber-predicts-arrival-times/)).

**Live tracking** subscribes the customer's connection to `order:{id}`. Tracking Fan-out forwards order status events. Once a courier is assigned, it also forwards that courier's positions from the location stream, throttled to one every few seconds. The courier's location is shared with the customer only for the duration of the order. Connections use WebSockets or Server-Sent Events, with push notifications for the big moments (accepted, picked up, arriving) and a plain `GET /v1/orders/{id}` when the app reconnects ([real-time communication](supp:real-time-communication#scaling-persistent-connections), [notification system](supp:problems/notification-system)).

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Food delivery: scaled design",
  "nodes": [
    { "id": "customer", "type": "client", "label": "Customer App", "x": 0, "y": 1 },
    { "id": "rest", "type": "client", "label": "Restaurant Tablet", "x": 0, "y": 4 },
    { "id": "courier", "type": "client", "label": "Courier App", "x": 0, "y": 6 },
    { "id": "gw", "type": "lb", "label": "WS Gateway Fleet", "x": 1, "y": 4 },
    { "id": "menu", "type": "service", "label": "Menu Service (xN)", "x": 3, "y": 0 },
    { "id": "order", "type": "service", "label": "Orders (city shards)", "x": 3, "y": 2 },
    { "id": "loc", "type": "service", "label": "Location Service", "x": 3, "y": 6 },
    { "id": "avail", "type": "cache", "label": "Availability Cache", "x": 5, "y": 0 },
    { "id": "orderdb", "type": "sql", "label": "Order Shards", "x": 5, "y": 2 },
    { "id": "bus", "type": "stream", "label": "Order Event Log", "x": 5, "y": 4 },
    { "id": "track", "type": "service", "label": "Tracking Fan-out", "x": 7, "y": 1 },
    { "id": "supply", "type": "analytics", "label": "Supply-Demand Control", "x": 7, "y": 3 },
    { "id": "dispatch", "type": "service", "label": "Dispatch (per zone)", "x": 7, "y": 5 },
    { "id": "eta", "type": "service", "label": "ETA & Prep Models", "x": 9, "y": 5 }
  ],
  "edges": [
    { "from": "customer", "to": "gw" },
    { "from": "rest", "to": "gw" },
    { "from": "courier", "to": "gw" },
    { "from": "gw", "to": "menu" },
    { "from": "menu", "to": "avail", "label": "sold out, paused" },
    { "from": "gw", "to": "order" },
    { "from": "order", "to": "orderdb" },
    { "from": "orderdb", "to": "bus", "label": "outbox" },
    { "from": "gw", "to": "loc" },
    { "from": "loc", "to": "dispatch", "label": "positions" },
    { "from": "loc", "to": "supply", "label": "idle couriers" },
    { "from": "bus", "to": "dispatch" },
    { "from": "bus", "to": "supply", "label": "open orders" },
    { "from": "supply", "to": "menu", "label": "fees, radius" },
    { "from": "dispatch", "to": "eta" },
    { "from": "bus", "to": "track" },
    { "from": "track", "to": "gw", "label": "push" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat.

**1. Partition by geography.** A customer, a restaurant and a courier in one order are always in the same city. Shard orders and deliveries by `city_id`, and run **one dispatcher per zone**. That makes the dispatch problem naturally parallel and keeps every transaction on one shard ([partitioning in depth](supp:topics/partitioning-in-depth)). A dense downtown that is too big for one dispatch round is split into smaller zones, with couriers near a border visible to both sides.

**2. The dinner peak: balance supply and demand per zone.** A **supply-demand controller** computes, every minute and per zone, the ratio of open deliveries to available couriers from the event and location streams ([stream processing](supp:batch-and-stream-processing)). When the ratio climbs, it pulls levers in order:

* **Courier incentives** ("peak pay") announced ahead of the usual peak bring more couriers online.
* **Dynamic delivery fees** in the busy zone lower demand a little and fund the incentives.
* **Longer quoted ETAs and a smaller delivery radius**, so customers are not promised what cannot be delivered.
* **Hide restaurants or throttle their intake** when the zone has no couriers, or when a kitchen's own queue is too long (its `prep_load`). A restaurant overwhelmed with orders makes every courier wait.

Because the controller feeds into menus and discovery, these changes take effect within a minute. This is a feedback loop, so changes are smoothed to avoid oscillation.

**3. Browsing load.** Versioned menu documents are immutable and served from caches and a CDN; only the small availability records are read live ([distributed caching](supp:topics/distributed-caching)). Discovery results for a zone (open restaurants, base ETAs) are recomputed every minute and shared by everyone in the zone.

**4. Connections and fan-out.** About 1.4 million open connections at the dinner peak (≈480,000 couriers, 500,000 restaurant tablets, ≈420,000 customers watching) need a gateway fleet sized by connections, a session registry, and a pub/sub layer that routes `order:{id}` updates to the right gateway, as in the [chat system](supp:problems/chat-system#step-4-scale-the-design). Throttle position updates per subscriber, and send nothing to customers who are not looking.

**5. Failures, handled as events.** Each failure path is an explicit transition, not an exception:

* **Restaurant rejects or never answers**: cancel the order, void the authorization, notify the customer immediately, and lower the restaurant's ranking or pause it after repeated misses.
* **Item missing**: the restaurant marks it on the tablet; the customer approves a substitute or a partial refund before pickup, and the capture amount changes.
* **Courier unassigns or goes silent** (no movement towards the restaurant): the delivery returns to `UNASSIGNED` with `attempt + 1` and higher priority in the next dispatch round. The old courier's acknowledgement is ignored because it carries the old attempt number (a fencing token, as in [distributed locking](supp:topics/distributed-locking#fencing-tokens)). The customer gets an updated ETA. Before pickup the delivery is reassigned; after pickup it cannot be: the order goes to `DELIVERY_FAILED`, the customer is refunded or the order remade, and the restaurant is still paid.
* **Food ready, no courier**: raise priority, widen the search radius, and add a per-delivery incentive.
* **Dispatcher crash**: the dispatcher keeps no state of its own; deliveries and offers live in the database, so a replacement takes over the zone on the next round ([leader election](supp:consensus-and-quorums#leader-election)).

All event consumers are idempotent by `(order_id, event_seq)`, because the event log delivers at least once ([delivery semantics](supp:topics/messaging-in-depth#delivery-semantics-where-duplicates-and-losses-come-from)).

**6. Learning from every delivery.** The order event log feeds a warehouse where prep-time and ETA models are retrained, and where quoted ETAs are compared with actual ones per restaurant and zone ([observability](supp:observability)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not dispatch the moment an order is placed?** The courier would wait at the counter for most of the prep time; dispatching against the predicted ready time frees them for other work and enables batching.
* **How do you stop batching from hurting customers?** Accept a batch only if each order's delivery is delayed by less than a few minutes compared with going alone, and cap the batch size.
* **How do you handle scheduled orders ("deliver at 19:30")?** Store them with a target time and release them to the restaurant at target − prep − travel, using a durable timer ([job scheduler](supp:problems/job-scheduler)).
* **A restaurant is always slower than it says. What happens?** The prep-time model learns from its history and overrides its stated estimate; persistent gaps feed back into its ranking.
* **What if a city's dispatch service goes down?** Orders keep being accepted, deliveries queue as unassigned, and a standby dispatcher takes the zone over from the database state within one round.
* **How is this different from ride-hailing matching?** The kitchen adds a predicted wait, so dispatch optimizes the arrival *time*, can batch several orders per courier, and has three parties that can each fail.

### Common mistakes

* Treating the problem as ride-hailing and dispatching the nearest courier immediately.
* Quoting a single-number ETA that ignores prep time and its uncertainty.
* One state machine for order and delivery, so a courier reassignment looks like an order change.
* Caching menus and availability together, so a sold-out toggle invalidates the whole menu, or not re-checking availability at order time.
* No plan for restaurant rejection or silence, which leaves customers waiting for an order that is not being cooked.
* Ignoring supply: accepting unlimited orders in a zone with no couriers during the dinner peak.

## Source(s) and further reading

* [DeepETA: How Uber Predicts Arrival Times Using Deep Learning (Uber Engineering)](https://www.uber.com/blog/deepeta-how-uber-predicts-arrival-times/)
* [Next-Generation Optimization for Dasher Dispatch at DoorDash (DoorDash Engineering)](https://careersatdoordash.com/blog/next-generation-optimization-for-dasher-dispatch-at-doordash/)
* [Vehicle routing problem (Wikipedia)](https://en.wikipedia.org/wiki/Vehicle_routing_problem)
* [Hungarian algorithm (Wikipedia)](https://en.wikipedia.org/wiki/Hungarian_algorithm)
* [Little's law (Wikipedia)](https://en.wikipedia.org/wiki/Little%27s_law)
* [Stripe: Place a hold on a payment method](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method) (partial capture and overcapture)
* [Design a Ride-Hailing Service](supp:problems/ride-hailing), [Geospatial indexing](supp:geospatial-indexing) and [Real-time communication](supp:real-time-communication)
