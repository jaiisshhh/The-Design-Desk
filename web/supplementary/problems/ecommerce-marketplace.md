# Design an E-commerce Marketplace (Amazon)

*A marketplace is one storefront where the platform and thousands of independent sellers list goods side by side. The same product (one pair of headphones with one barcode) can be offered by dozens of sellers at different prices, conditions and delivery speeds, and the product page must pick one of those offers to put behind the "Add to Cart" button. Behind that page sit a cart that must never lose an item, an order pipeline that reserves stock in one of many warehouses, takes payment and hands the parcel to fulfilment without a distributed transaction, and a sales day that brings ten times the normal traffic. This problem is about that single storefront with many sellers. A platform that hosts millions of separate shops is a different problem ([multi-tenant e-commerce](supp:problems/multi-tenant-ecommerce)), and the payment internals are covered in the [payment system](supp:problems/payment-system).*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Seller** lists an offer (price, stock, condition, delivery option) on an existing product, or creates a new product
* **Shopper** searches and opens a product page that shows one featured offer and the other sellers' offers
* **Shopper** adds items to a cart that is always available, on every device, and is merged with the guest cart on login
* **Shopper** places an order with items from several sellers; stock is reserved, the card is charged once, and nothing is oversold
* **Service** reserves inventory in a suitable warehouse and tracks the order through fulfilment, delivery, cancellation and return
* **Shopper** reads and writes product reviews
* **Service** stays available during peak sales events

#### Out of scope

* Recommendations, advertising and search ranking models
* Payment provider integration, the ledger and seller payouts ([payment system](supp:problems/payment-system))
* Warehouse operations (picking robots, carrier routing), tax and fraud scoring
* Hosting separate branded shops for merchants ([multi-tenant e-commerce](supp:problems/multi-tenant-ecommerce))

### Constraints and assumptions

#### State assumptions

All figures are assumptions for this exercise, not statistics about any real marketplace.

* **400 million products** and **1 billion offers** (2.5 per product on average, heavily skewed: popular products have dozens)
* **100 million daily active shoppers**; each opens 20 product pages, runs 10 searches and makes 5 cart changes per day
* **10 million orders per day**, 3 line items and 1.5 sellers per order on average
* Sellers reprice and restock often: each offer changes **5 times per day** on average
* Product record ~10 KB (attributes, description) plus 5 images of ~200 KB; offer ~500 bytes; order ~5 KB; review ~1 KB; 2 million new reviews per day
* Product page payload (HTML + JSON, excluding images) ~100 KB
* Peak hour is 3× the daily average. On a **sales day**, page traffic peaks at 10× the normal average; orders reach 5× the normal daily total, and the peak hour is 3× that day's average
* Targets: product page p99 under 200 ms; cart writes always accepted; zero oversells; no double charges

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Product pages: 100 million × 20 = 2 billion per day → 2,000,000,000 / 86,400 ≈ **23,100 per second**
    * Normal peak: 3 × 23,100 ≈ 69,000 per second; sales-day peak: 10 × 23,100 ≈ **231,000 per second**
* Searches: 1 billion per day ≈ **11,600 per second**
* Cart writes: 500 million per day ≈ **5,800 per second**
* Orders: 10 million / 86,400 ≈ **116 per second** on a normal day
    * Sales day: 50 million / 86,400 ≈ 579 per second; peak hour 3 × 579 ≈ **1,740 orders per second**
    * Each order reserves ~3 line items → ~5,200 inventory reservations and 1,740 payment authorizations per second
* Offer updates: 1 billion × 5 = 5 billion per day ≈ **58,000 per second**, the largest write stream in the system, 500 times the order rate
* Storage
    * Products: 400 million × 10 KB = **4 TB**; offers: 1 billion × 500 bytes = **500 GB**
    * Images: 400 million × 5 × 200 KB = **400 TB** in object storage, served by a CDN
    * Orders: 10 million × 5 KB = **50 GB per day** → × 365 ≈ **18 TB per year** (before replication)
    * Reviews: 2 million × 1 KB = 2 GB per day → ~730 GB per year
* Bandwidth (page data, not images): 23,100 × 100 KB ≈ **2.3 GB/s** on average, ~23 GB/s at the sales-day peak, which is why most of it must be served from caches

Two things stand out: offer changes outnumber orders by more than two orders of magnitude, and sales-day peaks are an order of magnitude above normal.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "E-commerce marketplace: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Shoppers & Sellers", "x": 0, "y": 3 },
    { "id": "gw", "type": "lb", "label": "API Gateway", "x": 1, "y": 3 },
    { "id": "catalog", "type": "service", "label": "Catalog & Offers", "x": 3, "y": 0 },
    { "id": "search", "type": "service", "label": "Search Service", "x": 3, "y": 2 },
    { "id": "cart", "type": "service", "label": "Cart Service", "x": 3, "y": 4 },
    { "id": "order", "type": "service", "label": "Order Service", "x": 3, "y": 6 },
    { "id": "catdb", "type": "nosql", "label": "Product & Offer DB", "x": 5, "y": 0 },
    { "id": "idx", "type": "search", "label": "Search Index", "x": 5, "y": 2 },
    { "id": "cartdb", "type": "nosql", "label": "Cart Store", "x": 5, "y": 4 },
    { "id": "orderdb", "type": "sql", "label": "Orders DB", "x": 5, "y": 7 },
    { "id": "bus", "type": "stream", "label": "Event Bus", "x": 7, "y": 1 },
    { "id": "inv", "type": "service", "label": "Inventory Service", "x": 7, "y": 5 },
    { "id": "pay", "type": "service", "label": "Payment Service", "x": 7, "y": 7 },
    { "id": "ful", "type": "service", "label": "Fulfilment Service", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "gw" },
    { "from": "gw", "to": "catalog" },
    { "from": "gw", "to": "search" },
    { "from": "gw", "to": "cart" },
    { "from": "gw", "to": "order", "label": "checkout" },
    { "from": "catalog", "to": "catdb" },
    { "from": "search", "to": "idx" },
    { "from": "cart", "to": "cartdb" },
    { "from": "order", "to": "orderdb" },
    { "from": "order", "to": "inv", "label": "reserve" },
    { "from": "order", "to": "pay", "label": "authorize" },
    { "from": "order", "to": "ful", "label": "ship" },
    { "from": "catalog", "to": "bus", "label": "offer changed" },
    { "from": "bus", "to": "idx", "label": "index" }
  ]
}
```

* The **Catalog & Offers** service owns products (what the thing is) and offers (who sells it, for how much). Every offer change is published on the **event bus**, which keeps the search index, page caches and the featured offer up to date.
* The **Cart Service** stores carts in a highly available key-value store.
* The **Order Service** runs checkout as a **saga**: it reserves stock with the **Inventory Service**, authorizes payment with the **Payment Service**, and hands confirmed orders to **Fulfilment**, the warehouses or the seller.
* Services own their data; they communicate through APIs and events, never through each other's tables ([microservices](#microservices)).

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Seller lists an offer and the page shows a featured offer

**Products vs offers.** One page per seller would make search return 40 copies of the same headphones. A seller supplies a global identifier such as a GTIN (the barcode number); the catalog matches it to an existing product and creates only an **offer**. Items without one go through a matching pipeline (title, brand, attributes) and become new products if nothing matches.

```sql
-- Products: 4 TB, read-heavy, flexible attributes per category -> document store, sharded by product_id
-- product:{product_id} -> {title, brand, category_id, gtin, attributes{...}, image_keys[...]}

-- Offers: wide-column table, one partition per product
CREATE TABLE offers (
  product_id      BIGINT,
  offer_id        BIGINT,
  seller_id       BIGINT,
  price_cents     BIGINT,
  shipping_cents  BIGINT,
  condition       TEXT,        -- new | used_like_new | used_good
  fulfilled_by    TEXT,        -- platform | seller
  in_stock        BOOLEAN,     -- denormalized from the inventory service
  handling_days   INT,
  updated_at      TIMESTAMP,
  PRIMARY KEY ((product_id), offer_id)
);
```

Partitioning by `product_id` lets the page and the featured-offer job read all of a product's offers with one query.

**Choosing the featured offer.** The offer behind the button is the default choice, so it matters a great deal to sellers (on Amazon this is the "Buy Box"). Real algorithms are not public; propose a simple, explainable score of your own:

1. **Eligibility filter**: in stock, seller in good standing, and the landed price (price + shipping) not far above a reference price, to keep price gouging off the button.
2. **Score**: mostly landed price, then seller quality (on-time shipping, low cancellation rate) and delivery speed.
3. **Deterministic tie-break**, so the featured offer does not flicker between page loads.

```python
from dataclasses import dataclass


@dataclass
class Offer:
    offer_id: str
    price_cents: int
    shipping_cents: int
    in_stock: bool
    delivery_days: int
    seller_score: float          # 0..1 from recent orders: on time, not cancelled, no defects
    seller_in_good_standing: bool


def featured_offer(offers: list[Offer], reference_cents: int | None = None) -> Offer | None:
    eligible = [o for o in offers
                if o.in_stock and o.seller_in_good_standing and o.seller_score >= 0.9]
    if reference_cents is not None:              # no price gouging on the button
        eligible = [o for o in eligible
                    if o.price_cents + o.shipping_cents <= 1.2 * reference_cents]
    if not eligible:
        return None                              # page shows "see all buying options"
    cheapest = min(o.price_cents + o.shipping_cents for o in eligible)

    def score(o: Offer) -> float:
        landed = max(1, o.price_cents + o.shipping_cents)    # a free offer must not divide by 0
        price = max(1, cheapest) / landed                    # 1.0 for the cheapest
        speed = 1 / (1 + 0.1 * o.delivery_days)
        return 0.6 * price + 0.25 * o.seller_score + 0.15 * speed

    return max(eligible, key=lambda o: (score(o), -(o.price_cents + o.shipping_cents), o.offer_id))


a = Offer("a", 2000, 500, True, 2, 0.95, True)
b = Offer("b", 2400, 0, True, 1, 0.97, True)
free = Offer("free", 0, 0, True, 3, 0.92, True)
assert featured_offer([a, b]).offer_id == "b"            # cheaper landed price, faster
assert featured_offer([a, b, free]).offer_id == "free"   # zero landed price: no ZeroDivisionError
assert featured_offer([a], reference_cents=2000) is None  # 2,500 > 1.2 x 2,000
```

The score is computed **when offers change, not when pages are read**. A consumer of offer-change events, partitioned by `product_id` so one worker handles a product's events in order, recomputes it and writes a denormalized **product view** (product, featured offer, the five best other offers, rating summary) to a cache. Repricing tools can change a hot product's offers many times a minute, so the worker **coalesces** events and recomputes at most once a second per product. The price on the page is advisory; checkout re-reads the offer.

### Use case: Shopper searches for products

Search indexes **products, not offers**: one document per product with title, brand, facets, rating, and the denormalized featured price and in-stock flag, updated from the same offer events within seconds. That lag is fine because the page and checkout read the current offer. Index shards are replicated for read throughput and queried in parallel ([scatter-gather](supp:scatter-gather)). Suggestions while typing are a separate service ([typeahead problem](supp:problems/typeahead-autocomplete)); ranking is out of scope.

### Use case: Shopper adds items to a highly available cart

A rejected "add to cart" is lost revenue, and a cart is only ever touched by one shopper. That makes it a natural fit for an **AP key-value store**: accept writes on any replica, even during a partition, and reconcile later. Amazon's Dynamo paper describes exactly this requirement for its shopping cart ([Dynamo paper notes](supp:papers/4-dynamo)).

```text
cart:{cart_id} -> { item_key: [quantity, updated_at_ms], ... }    # item_key = offer_id
cart_id = user_id for signed-in shoppers, a random device id for guests (cookie), TTL 30 days for guests
```

The cart stores **offer ids and quantities, not prices**; prices are looked up when it is displayed. Concurrent writes from two devices, or from two replicas during a partition, produce divergent versions. Merging whole carts as a union of items brings deleted items back, the anomaly the Dynamo paper reports. Instead, resolve **per item with last-writer-wins and tombstones**: removing an item writes quantity 0 with a timestamp instead of deleting the key ([conflict resolution](supp:conflict-resolution)).

```python
def merge_carts(a: dict, b: dict) -> dict:
    """Each cart maps item_key -> (quantity, updated_at_ms); quantity 0 is a tombstone.
    Per item the later write wins (ties: larger quantity). The merge is commutative,
    associative and idempotent, so replicas can merge in any order, any number of times."""
    merged = dict(a)
    for key, (qty, ts) in b.items():
        if key not in merged or (ts, qty) > (merged[key][1], merged[key][0]):
            merged[key] = (qty, ts)
    return merged
```

**Merge on login.** When a guest signs in, the service merges `cart:{device_id}` into `cart:{user_id}` with the same function, then deletes the guest cart. Because the merge is idempotent, a retried login or two tabs logging in at once cannot double quantities, as summing them would. Timestamps come from the cart service, not the device; occasional clock skew picking the "wrong" write is acceptable for a cart. Tombstones are garbage-collected after a grace period longer than the longest time replicas can stay out of sync (as Cassandra's `gc_grace_seconds` does), or when the guest cart's TTL expires.

### Use case: Shopper places an order (the checkout saga)

An order touches four services with their own databases: orders, inventory (sharded by SKU), payment and fulfilment. Two-phase commit across them would block whenever one is slow, and an external payment provider cannot take part anyway. We use an **orchestrated saga**: a sequence of local transactions, each with a compensating action ([sagas](supp:distributed-transactions-and-idempotency#sagas)).

```text
POST /v1/orders
Idempotency-Key: 4b9d…                       (generated by the client once per checkout attempt)
{ "cart_id": "u_812", "address_id": 77, "payment_method_id": "pm_31" }
→ 202 { "order_id": 5550123, "status": "PENDING" }
```

| Step | Local transaction | Compensation |
|---|---|---|
| 1. Create order | Insert `PENDING` order with re-priced line items; unique `(user_id, idempotency_key)` | Mark `CANCELLED` |
| 2a…2n. Reserve line *i* (one step per line item) | Choose a warehouse for the line and reserve conditionally (below) | Release that line's reservation |
| 3. Authorize payment | Authorize, do not capture, with key `order_id:attempt` | Void the authorization |
| 4. Confirm | Commit every line's hold (`HELD` → `COMMITTED`, no expiry; re-reserve a line the sweeper released), then order `CONFIRMED`; split into shipments per warehouse or seller; emit `OrderConfirmed` | A line that cannot be re-reserved fails the step: release all lines, void the authorization, cancel. After `CONFIRMED`: none, cancellation is a business flow |
| 5. Ship | Each shipment is charged when it leaves the building: either a capture against the authorization, where the processor supports multiple captures, or a new charge on the saved payment method. Re-authorize before the authorization expires (about 7 days for online card payments) for anything that ships later | Refund, return |

```python
class StepFailed(Exception):
    """A definite failure (sold out, card declined), not a timeout."""


def run_saga(order_id: int, steps: list, log: list) -> str:
    """steps: (name, action, compensation) triples, one reserve step per line item. Every
    action and compensation must be idempotent for (order_id, name): after a crash the
    orchestrator replays from its log. Only completed steps are compensated, so a step that
    fails must leave nothing behind (all-or-nothing), or must undo its own partial work
    before raising StepFailed."""
    done = []
    for name, action, compensate in steps:
        try:
            action(order_id)
        except StepFailed:
            log.append(("failed", name))
            for prev_name, prev_compensate in reversed(done):
                prev_compensate(order_id)        # in production: retried until it succeeds
                log.append(("compensated", prev_name))
            return "CANCELLED"
        log.append(("done", name))
        done.append((name, compensate))
    return "CONFIRMED"


stock = {"sku-1": 5, "sku-2": 0}                 # available units (on_hand - reserved)
held = {}                                        # (order_id, line_no) -> (sku, qty)


def reserve_step(line_no: int, sku: str, qty: int) -> tuple:
    def reserve(order_id: int) -> None:
        if (order_id, line_no) in held:          # redelivered command: already reserved
            return
        if stock[sku] < qty:
            raise StepFailed(f"{sku} sold out")  # nothing reserved: all-or-nothing
        stock[sku] -= qty
        held[(order_id, line_no)] = (sku, qty)

    def release(order_id: int) -> None:
        if (order_id, line_no) in held:
            line_sku, line_qty = held.pop((order_id, line_no))
            stock[line_sku] += line_qty

    return (f"reserve line {line_no}", reserve, release)


lines = [("sku-1", 2), ("sku-2", 1)]
steps = [reserve_step(n, sku, qty) for n, (sku, qty) in enumerate(lines, start=1)]
steps.append(("authorize payment", lambda o: None, lambda o: None))
log = []
assert run_saga(5550123, steps, log) == "CANCELLED"   # line 2 is sold out...
assert held == {} and stock["sku-1"] == 5             # ...and line 1's hold was released
assert log == [("done", "reserve line 1"), ("failed", "reserve line 2"),
               ("compensated", "reserve line 1")]
stock["sku-2"] = 3                                    # restocked: the next order goes through
assert run_saga(5550124, steps, []) == "CONFIRMED" and len(held) == 2
```

What makes the saga safe in production:

* **Durable saga state.** Each step is recorded in the orders database with an **outbox** row for the next command, so a crash never loses a step ([outbox and CDC](supp:topics/messaging-in-depth#cdc-and-the-outbox)).
* **Idempotent participants.** Commands are delivered at least once. Inventory keys reservations by `(order_id, line_no)`; payment sends `order_id:attempt` as the provider's idempotency key; a redelivered command returns the earlier result ([idempotency](supp:distributed-transactions-and-idempotency#idempotency), [delivery semantics](supp:topics/messaging-in-depth#delivery-semantics-where-duplicates-and-losses-come-from)).
* **Timeouts are not failures.** A timed-out payment call is retried with the same key or its status queried; only a definite decline triggers compensation.
* **Charge per shipment.** If one item cannot ship, only that shipment is cancelled and its amount is never charged. Authorizations expire; long lead times need re-authorization ([Stripe: place a hold on a payment method](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)).

**Order state machine.** Every transition is a conditional update, so a duplicate or late event cannot move an order backwards:

```text
PENDING -> RESERVED -> PAYMENT_AUTHORIZED -> CONFIRMED -> (shipments) PICKING -> SHIPPED -> DELIVERED
   |          |                                  |                                              |
   v          v                                  v                                              v
CANCELLED  PAYMENT_FAILED -> CANCELLED       CANCELLED (before any shipment)            RETURN_REQUESTED -> RETURNED -> REFUNDED
(no stock) (stock released)
```

```sql
UPDATE orders SET status = 'PAYMENT_AUTHORIZED', version = version + 1
 WHERE order_id = :id AND status = 'RESERVED';     -- 0 rows: duplicate event or cancelled meanwhile
```

The order's displayed status is derived from its shipments ("2 of 3 items shipped").

### Use case: Service reserves inventory across warehouses

```sql
CREATE TABLE inventory (
  sku_id       BIGINT NOT NULL,
  location_id  INT    NOT NULL,        -- a platform warehouse, or 0 for the seller's own stock
  on_hand      INT    NOT NULL,
  reserved     INT    NOT NULL DEFAULT 0,
  PRIMARY KEY (sku_id, location_id),
  CHECK (reserved <= on_hand)
);
CREATE TABLE reservations (
  order_id BIGINT, line_no INT, sku_id BIGINT, location_id INT, qty INT,
  status VARCHAR(10),                  -- HELD, COMMITTED, SHIPPED, RELEASED
  expires_at TIMESTAMP,                -- set while HELD, NULL once COMMITTED
  PRIMARY KEY (order_id, line_no)      -- one warehouse per line; a redelivered "reserve" finds its row
);
```

* **Choosing a warehouse.** Rank warehouses by delivery time and shipping cost to the address. Fill the whole order from the best single warehouse if possible (one parcel); otherwise split greedily, line by line. A line is always filled from one warehouse, which is why a reservation is keyed by `(order_id, line_no)`. Optimal splitting across a network is a hard problem of its own.
* **Reserving** is `UPDATE inventory SET reserved = reserved + :q WHERE sku_id = :s AND location_id = :l AND on_hand - reserved >= :q` plus a `HELD` reservation row with an `expires_at`, in one local transaction. Zero rows means try the next warehouse for that line; when none is left, the step fails and the saga compensates. The pattern is explained in the [multi-tenant e-commerce problem](supp:problems/multi-tenant-ecommerce#use-case-shopper-checks-out-without-overselling).
* **Confirming**: saga step 4 commits each line with `UPDATE reservations SET status='COMMITTED', expires_at=NULL WHERE order_id=:o AND line_no=:n AND status='HELD'`, and the order becomes `CONFIRMED` only once every line is committed. If a line is no longer `HELD` (the sweeper released it), it is reserved again; if the stock is gone, that is a failed reservation: the saga releases the other lines, voids the authorization and cancels.
* **Sweeper**: releases only `status='HELD' AND expires_at < now()`, with the same kind of conditional update (`… SET status='RELEASED' WHERE … AND status='HELD'`, and `reserved` drops in the same transaction), so exactly one of the sweeper and the confirm wins. Holds exist for abandoned or crashed checkouts; a hold can also expire mid-saga while a payment call is retried, so set the TTL well above the slowest payment.
* **Shipping**: when a shipment leaves, `on_hand` and `reserved` both drop for its `COMMITTED` rows, which become `SHIPPED`, so a redelivered event changes nothing.
* **Seller-fulfilled offers** reserve against the seller's declared stock (`location_id = 0`), which can be stale. The saga reserves against it synchronously; if the seller later cancels, that shipment is cancelled after confirmation (its amount is never charged) and the shopper is offered the next-best offer.

Inventory is sharded by `sku_id`, so a three-item order may touch three shards: each line item is its own saga step, with no cross-shard transaction.

### Use case: Shopper reads and writes reviews

Reviews are read far more than written and need no strong consistency: a document store partitioned by `product_id`, with asynchronous moderation for spam and abuse, and a **verified purchase** badge looked up from orders. A consumer of `ReviewPublished` events maintains the rating summary (count per star) and copies it into the product view and search document, so nothing averages on read. Order "most helpful" by a lower confidence bound on the helpful-vote ratio ([Wilson score interval](https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval)), so one vote out of one does not outrank 95 out of 100.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "E-commerce marketplace: scaled design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Shoppers & Sellers", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN (images, pages)", "x": 1, "y": 0 },
    { "id": "gw", "type": "lb", "label": "Gateway + Limits", "x": 1, "y": 3 },
    { "id": "view", "type": "service", "label": "Product Pages (xN)", "x": 3, "y": 0 },
    { "id": "vcache", "type": "cache", "label": "Product View Cache", "x": 5, "y": 0 },
    { "id": "search", "type": "search", "label": "Search Cluster", "x": 3, "y": 2 },
    { "id": "cart", "type": "service", "label": "Cart (xN)", "x": 3, "y": 4 },
    { "id": "cartdb", "type": "nosql", "label": "Cart KV (multi-region)", "x": 5, "y": 4 },
    { "id": "intake", "type": "queue", "label": "Order Intake Queue", "x": 3, "y": 6 },
    { "id": "orch", "type": "service", "label": "Order Orchestrators", "x": 5, "y": 6 },
    { "id": "orderdb", "type": "sql", "label": "Order Shards", "x": 5, "y": 7 },
    { "id": "bus", "type": "stream", "label": "Event Log", "x": 7, "y": 2 },
    { "id": "inv", "type": "service", "label": "Inventory (by SKU)", "x": 7, "y": 5 },
    { "id": "pay", "type": "service", "label": "Payment Service", "x": 7, "y": 7 }
  ],
  "edges": [
    { "from": "client", "to": "cdn", "label": "static, pages" },
    { "from": "cdn", "to": "gw", "label": "miss" },
    { "from": "client", "to": "gw", "label": "API" },
    { "from": "gw", "to": "view" },
    { "from": "view", "to": "vcache" },
    { "from": "gw", "to": "search" },
    { "from": "gw", "to": "cart" },
    { "from": "cart", "to": "cartdb" },
    { "from": "gw", "to": "intake", "label": "place order" },
    { "from": "intake", "to": "orch" },
    { "from": "orch", "to": "orderdb" },
    { "from": "orch", "to": "inv", "label": "reserve" },
    { "from": "orch", "to": "pay", "label": "authorize" },
    { "from": "orch", "to": "bus", "label": "order events" },
    { "from": "bus", "to": "search", "label": "reindex" },
    { "from": "bus", "to": "vcache", "label": "invalidate" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat.

**1. Product page reads (23,100 per second, 231,000 at peak).** Images and static assets come from the [CDN](supp:topics/cdn-in-depth). The shared part of a page (description, featured offer, rating) is the same for every shopper, so it comes from the **product view cache** and, with short TTLs, the CDN; personal parts (delivery date, "in your cart") load separately. Offer events invalidate the view ([distributed caching](supp:topics/distributed-caching)). Products in a hot deal also get a small in-process cache per page server, so one key cannot overload one cache node.

**2. The offer-update firehose (58,000 per second).** Partition the offer-change stream by `product_id` ([ordering and partitions](supp:topics/messaging-in-depth#ordering-partitions-and-consumer-groups)), coalesce per product, and batch partial updates to the search index. A wide-column offers table with an LSM engine absorbs the writes. Throttle misbehaving repricing bots per seller ([rate limiting](supp:rate-limiting)).

**3. Cart availability.** Replicate the cart store across regions, active-active; per-item last-writer-wins makes replicas converge, so a regional outage is invisible to shoppers ([multi-region](supp:multi-region-and-disaster-recovery)).

**4. Sales-day peaks (1,740 orders and 5,200 reservations per second).** The date is known weeks ahead, so this is mostly capacity planning:

* **Pre-scale and freeze.** Load-test at the forecast peak plus margin, scale stateless tiers and caches in advance, and freeze risky deploys; reactive autoscaling is too slow for a midnight launch ([autoscaling](supp:topics/scaling-in-depth#autoscaling)).
* **Queue the order intake.** `POST /orders` stores the order and returns `202 PENDING`; orchestrators drain an **intake queue** at the rate inventory and the payment provider sustain, and the confirmation follows seconds later. By Little's law, 1,740 orders per second × ~3 seconds per saga ≈ **5,200 sagas in flight**, which sizes the orchestrator pool. If the queue outgrows its drain rate, ask new shoppers to wait instead of letting latency grow without bound ([back pressure](supp:topics/messaging-in-depth#backpressure)).
* **Limited-quantity deals** concentrate thousands of attempts per second on one SKU: use a waiting room and a Redis stock gate in front of the database, as in the [multi-tenant flash sale](supp:problems/multi-tenant-ecommerce#step-4-scale-the-design). A hot inventory row can also be split into several bucket rows.
* **Shed non-essential load.** Turn off recommendations and review loading before touching search, cart or checkout ([load shedding](supp:resilience-patterns#load-shedding-and-graceful-degradation)).
* **Payment provider limits.** A rate limiter and circuit breaker per provider let the queue, not the provider, absorb the burst ([circuit breakers](supp:resilience-patterns#circuit-breakers)).

**5. Orders database.** Shard orders by `order_id`, with a per-customer index of recent orders ([partitioning in depth](supp:topics/partitioning-in-depth)). Sellers' views of their orders are built from the order event stream into a store partitioned by `seller_id`, instead of querying across shards. Best-seller lists and sales ranks come from the same stream ([primer: sales rank](primer:solutions/system_design/sales_rank/README.md)).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not reserve stock when the item goes into the cart?** Many carts are abandoned, so stock would be hoarded; reserve at order placement and show "only 2 left" as a hint.
* **A seller cancels a confirmed order. What happens?** That shipment is cancelled, its amount is never charged (or is refunded), and the shopper is offered the next-best offer.
* **How do you stop sellers gaming the featured offer?** Require good recent seller metrics, filter suspicious price swings, and let late shipments lower the score.
* **What if the price changes between cart and checkout?** Checkout re-prices every line and asks the shopper to confirm any increase; the order stores the accepted price.
* **How do returns flow?** As a new saga on the order: authorize the return, receive and inspect the item, restock or write it off, then refund.
* **Choreography instead of an orchestrator?** Fine for short chains; with four services and compensations, an orchestrator keeps the order's state and failures in one visible place ([Pattern: Saga](https://microservices.io/patterns/data/saga.html)).

### Common mistakes

* One product page per seller listing instead of products with many offers.
* Computing the featured offer on every page view instead of on offer changes.
* A cart in a strongly consistent store that rejects writes during failover, or a cart merge that sums quantities or resurrects deleted items.
* A distributed transaction (2PC) across orders, inventory and an external payment provider.
* Charging the card at order time for items that may never ship, instead of authorizing at checkout and charging each shipment as it leaves; or assuming one authorization allows any number of captures and lasts until the last item ships.
* Letting a confirmed order's stock hold expire, so a sweeper hands paid-for stock to someone else.
* Treating a payment timeout as a decline and compensating, which can leave a charged shopper without an order.

## Source(s) and further reading

* [Dynamo: Amazon's Highly Available Key-value Store (DeCandia et al., SOSP 2007)](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf) and the [Dynamo paper notes](supp:papers/4-dynamo)
* [Pattern: Saga (microservices.io)](https://microservices.io/patterns/data/saga.html)
* [Making retries safe with idempotent APIs (Amazon Builders' Library)](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/)
* [Stripe API: Idempotent requests](https://docs.stripe.com/api/idempotent_requests)
* [Stripe: Place a hold on a payment method](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method) (authorization windows, one capture per authorization for most payments)
* [Wilson score interval (Wikipedia)](https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval)
* [Distributed transactions, sagas and idempotency](supp:distributed-transactions-and-idempotency), [Message queues, pub/sub and CDC](supp:topics/messaging-in-depth), [Design a Payment System](supp:problems/payment-system) and [Design a Multi-Tenant E-commerce Platform](supp:problems/multi-tenant-ecommerce)
