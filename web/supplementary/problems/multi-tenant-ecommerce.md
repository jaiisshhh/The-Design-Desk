# Design a Multi-Tenant E-commerce Platform (Shopify)

*A hosted commerce platform lets millions of merchants run online shops without running servers. Every shop has its own catalogue, storefront, checkout, orders and third-party apps, but they all share one fleet of machines and databases. Shop sizes are very uneven. Most shops sell a few orders a week, while a few run limited "drops" where a million shoppers arrive in minutes to fight over 10,000 units. One tenant's flash sale can then send more traffic than the whole platform averages. The design has to keep tenants isolated from each other, survive those spikes without overselling, take payments safely through external providers, feed a large app ecosystem with events, and move a merchant that has outgrown its database without downtime.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Shopper** browses a shop's storefront (home, collection and product pages), including during flash sales
* **Shopper** checks out a cart; the platform reserves inventory and **never oversells**
* **Shopper** pays through an external payment provider; each order is charged exactly once
* **Merchant and apps** manage products, inventory and orders through an Admin API, within per-tenant rate limits
* **Apps** subscribe to events (order created, inventory changed) and receive them as webhooks
* **Service** isolates tenants, so one shop's spike or bug does not degrade other shops
* **Service** moves a large shop to a different database shard without downtime

#### Out of scope

* Shipping, tax calculation, fulfilment and point-of-sale hardware
* Storefront theme rendering details and search relevance
* The payment provider's internals and the ledger ([payment system](supp:problems/payment-system) covers those)
* Billing merchants for their subscription

### Constraints and assumptions

#### State assumptions

All figures are assumptions for this exercise, not statistics about any real platform.

* **2 million shops**. Traffic is heavily skewed: a few thousand large shops produce a large share of it
* **500 million** storefront requests per day (pages and storefront API); peak hour is 3× average, and a platform-wide sales event is 10× average
* **Flash sale**: one shop releases 10,000 units; 1 million shoppers arrive within 5 minutes, making ~10 requests each, and most try to check out in the first minute
* **10 million orders per day**; an order with its line items and addresses is ~4 KB
* Catalogue: on average 200 products per shop at ~4 KB each, with images in object storage
* Each order generates ~30 webhook deliveries in total (order, payment, inventory and product events to several subscribed apps)
* Apps make **2 billion** Admin API calls per day
* A storefront page is ~100 KB (HTML and data; static assets come from the CDN)
* Targets: storefront p99 under 300 ms; checkout available during spikes, even if shoppers have to queue; zero oversells

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Storefront: 500 million / 86,400 ≈ **5,800 requests per second** on average
    * Peak hour: ~17,400 per second; sales event: ~58,000 per second
* Flash sale, one shop: 1 million × 10 / 300 s ≈ **33,000 requests per second**, almost 6 times the whole platform's average, aimed at one tenant
    * Checkout attempts: ~1 million in ~60 s ≈ **16,700 per second** against the same 10,000 units, so about 99% of them must fail cleanly
* Orders: 10 million / 86,400 ≈ **116 per second**, ~1,160 per second during a sales event
* Storage
    * Orders: 10 million × 4 KB = **40 GB per day** → × 365 ≈ **14.6 TB per year**, ~44 TB with 3 replicas
    * Catalogue: 2 million × 200 × 4 KB = **1.6 TB** in total
* Webhooks: 10 million × 30 = 300 million per day ≈ **3,500 deliveries per second**
* Admin API: 2 billion / 86,400 ≈ **23,000 calls per second**
* Bandwidth: 5,800 × 100 KB ≈ **580 MB/s** on average; the single flash sale alone is 33,000 × 100 KB ≈ 3.3 GB/s, which only edge caching can absorb

The averages are modest for the number of shops. The hard parts are **skew** (one tenant can exceed the platform average) and **correctness under contention** (16,700 attempts per second for one item).

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Multi-tenant e-commerce: high-level design",
  "nodes": [
    { "id": "shoppers", "type": "client", "label": "Shoppers", "x": 0, "y": 2 },
    { "id": "merchants", "type": "client", "label": "Merchants & Apps", "x": 0, "y": 5 },
    { "id": "cdn", "type": "cdn", "label": "CDN / Edge Cache", "x": 1, "y": 0 },
    { "id": "lb", "type": "lb", "label": "LB + Shop Router", "x": 2, "y": 3 },
    { "id": "routing", "type": "sql", "label": "Shop-to-Pod Routing", "x": 2, "y": 6 },
    { "id": "store", "type": "web", "label": "Storefront Service", "x": 4, "y": 1 },
    { "id": "checkout", "type": "service", "label": "Checkout Service", "x": 4, "y": 3 },
    { "id": "admin", "type": "service", "label": "Admin API", "x": 4, "y": 5 },
    { "id": "pod", "type": "sql", "label": "Pod DBs (MySQL)", "x": 6, "y": 3 },
    { "id": "psp", "type": "external", "label": "Payment Providers", "x": 6, "y": 1 },
    { "id": "log", "type": "stream", "label": "Event Log", "x": 6, "y": 6 },
    { "id": "hooks", "type": "worker", "label": "Webhook Delivery", "x": 8, "y": 6 },
    { "id": "apps", "type": "external", "label": "App Endpoints", "x": 9, "y": 4 }
  ],
  "edges": [
    { "from": "shoppers", "to": "cdn", "label": "pages" },
    { "from": "cdn", "to": "lb", "label": "miss" },
    { "from": "shoppers", "to": "lb", "label": "cart, checkout" },
    { "from": "merchants", "to": "lb", "label": "Admin API" },
    { "from": "lb", "to": "routing", "label": "lookup pod" },
    { "from": "lb", "to": "store" },
    { "from": "lb", "to": "checkout" },
    { "from": "lb", "to": "admin" },
    { "from": "store", "to": "pod", "label": "reads" },
    { "from": "checkout", "to": "pod", "label": "reserve, order" },
    { "from": "checkout", "to": "psp", "label": "charge" },
    { "from": "admin", "to": "pod" },
    { "from": "pod", "to": "log", "label": "outbox" },
    { "from": "log", "to": "hooks" },
    { "from": "hooks", "to": "apps", "label": "signed POST" }
  ]
}
```

* **Pods.** Shops are grouped into **pods**, each with its own isolated datastores (here: a MySQL primary with replicas, Redis and job queues). Stateless application servers are shared, but each request is served against exactly one pod. Shopify has described this architecture, including a router in its load balancers that matches each request to a pod (see sources).
* **Routing.** The load balancer finds the shop from the host name (`myshop.example.com` or a custom domain), looks up `shop → pod` in a small routing database (cached everywhere), and tags the request so the application connects to that pod's datastores.
* **Storefront Service** renders pages from catalogue data, and most responses are cached at the edge. **Checkout Service** reserves inventory, calls the **payment provider (PSP)** and creates orders. The **Admin API** serves merchants and apps.
* Every state change writes an **outbox** row in the same pod transaction. A relay streams those rows to an **event log**, and **webhook workers** deliver them to app endpoints.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Service isolates tenants on shared infrastructure

| Isolation model | Isolation | Cost per tenant | Fits |
|---|---|---|---|
| Shared tables, `shop_id` on every row | Logical only | Lowest | Millions of small shops |
| Schema or database per tenant | Stronger | Millions of schemas to migrate | Thousands of tenants at most |
| Dedicated stack per tenant | Strongest | Highest | A handful of very large or regulated tenants |

We use **shared tables inside pods**, with the option to give a very large merchant a pod of its own. Every table leads with `shop_id`:

```sql
-- Global, small, unsharded
CREATE TABLE shops (
  shop_id     BIGINT PRIMARY KEY,
  domain      VARCHAR(255) UNIQUE NOT NULL,
  pod_id      INT          NOT NULL,
  state       VARCHAR(12)  NOT NULL DEFAULT 'active'   -- active, moving, frozen
);

-- In every pod
CREATE TABLE inventory_levels (
  shop_id     BIGINT NOT NULL,
  variant_id  BIGINT NOT NULL,
  location_id BIGINT NOT NULL,
  available   INT    NOT NULL CHECK (available >= 0),   -- enforced by MySQL 8.0.16+
  PRIMARY KEY (shop_id, variant_id, location_id)
);
CREATE TABLE inventory_reservations (
  shop_id        BIGINT      NOT NULL,
  reservation_id BIGINT      NOT NULL,
  checkout_id    BIGINT      NOT NULL,
  variant_id     BIGINT      NOT NULL,
  location_id    BIGINT      NOT NULL,
  quantity       INT         NOT NULL,
  status         VARCHAR(10) NOT NULL,          -- HELD, COMMITTED, RELEASED
  expires_at     TIMESTAMP   NOT NULL,
  PRIMARY KEY (shop_id, reservation_id),
  UNIQUE KEY one_hold (shop_id, checkout_id, variant_id, location_id),  -- a retried /complete reuses its hold
  KEY expiring (status, expires_at)
);
CREATE TABLE orders (
  shop_id      BIGINT NOT NULL,
  order_id     BIGINT NOT NULL,
  checkout_id  BIGINT NOT NULL,
  total_cents  BIGINT NOT NULL,
  currency     CHAR(3) NOT NULL,
  status       VARCHAR(12) NOT NULL,           -- PENDING_PAYMENT, PAID, CANCELLED
  created_at   TIMESTAMP NOT NULL,
  PRIMARY KEY (shop_id, order_id),
  UNIQUE KEY one_order_per_checkout (shop_id, checkout_id)
);
```

* **`shop_id` first in every primary key** keeps one shop's rows together. It is also what lets a shop be copied to another pod with a simple `WHERE shop_id = ?` filter.
* **Enforce scoping in one place.** The data-access layer adds `shop_id = :current_shop` to every query and refuses queries without it. Tests fail on unscoped queries. Forgetting this filter is how one merchant could see another's orders.
* **No cross-shop joins or transactions** inside the product. Platform-wide reporting reads from an analytics copy, not from pods.

### Use case: Shopper checks out without overselling

```
POST /checkouts/{checkout_id}/complete
Idempotency-Key: 7c1e9a…                 (generated by the browser once per checkout attempt; reused on retry)
{ "payment_session": "…" }
→ 200 { "order_id": 1009, "status": "PAID" }   |  409 { "error": "sold_out", "variant_id": 55 }
```

When to reserve stock is a product decision with a technical cost:

| Reserve at | Pro | Con |
|---|---|---|
| Add to cart | Shopper never loses an item at the last step | Carts hoard stock; most carts are abandoned |
| Start of payment, with a TTL (our choice) | Only serious buyers hold stock, for a short time | Shopper can reach payment and then find it sold out |
| After payment succeeds | No holds at all | Must refund whoever loses the race |

Reserving is a **conditional decrement** plus a reservation row, in one pod transaction:

```sql
BEGIN;
-- Lock rows in a fixed order (variant_id, location_id) for multi-item carts to avoid deadlocks.
UPDATE inventory_levels
   SET available = available - :qty
 WHERE shop_id = :shop AND variant_id = :v AND location_id = :loc AND available >= :qty;
-- 0 rows updated → sold out: ROLLBACK (and INCRBY the stock gate back) and return 409.
INSERT INTO inventory_reservations
  (shop_id, reservation_id, checkout_id, variant_id, location_id, quantity, status, expires_at)
VALUES (:shop, :rid, :checkout, :v, :loc, :qty, 'HELD', NOW() + INTERVAL 10 MINUTE);
COMMIT;
```

`available >= :qty` in the `WHERE` clause (with the `CHECK` constraint, enforced by MySQL 8.0.16+, as a backstop) is what makes overselling impossible. A retried `/complete` hits the `one_hold` unique key and reuses the existing HELD row, so a retry cannot hold stock twice. Two shoppers racing for the last unit serialize on the row lock, and the second one updates zero rows.

* **Payment succeeds:** `UPDATE inventory_reservations SET status='COMMITTED' WHERE … AND status='HELD'`, and the order becomes `PAID`, in one transaction.
* **Payment fails or the hold expires:** a sweeper, in one transaction, flips `HELD → RELEASED` (conditionally, so it happens once) and adds the quantity back to `available` (and `INCRBY`s the stock gate, so released units can be sold again). Holds and lazy expiry are covered in depth in the [ticket booking problem](supp:problems/ticket-booking#use-case-user-holds-seats).
* **Late success:** if the PSP confirms after the hold was released, try to reserve again. If the stock is gone, refund automatically. This race is why the TTL should be comfortably longer than a typical payment.

### Use case: Shopper pays through an external provider

The checkout calls the PSP with an **idempotency key** derived from the checkout and a payment-attempt number that changes only after a definite failure, so a timeout followed by a retry reuses the key and cannot charge twice. Many PSP APIs accept such a key (see Stripe's documentation below).

1. Create the order as `PENDING_PAYMENT` (the unique `(shop_id, checkout_id)` key means a double-clicked "Pay" creates only one order).
2. Call the PSP with `Idempotency-Key = checkout_id:attempt_no`, where `attempt_no` advances only after the previous attempt has definitively failed (for example, a decline). A timeout is retried with the **same** key. Wait with a short timeout.
3. Mark the order `PAID` from the synchronous response **or** from the PSP's signed webhook, whichever arrives first. Both paths run the same conditional update, so a second arrival does nothing.
4. A reconciler queries the PSP for any order still pending after N minutes.

The payment-side details (state machine, ledger, reconciliation) are in the [payment system problem](supp:problems/payment-system#use-case-buyer-pays-for-an-order-exactly-once). The platform-specific twist is that **each merchant has its own PSP credentials and payout account**, so credentials are stored encrypted per shop and looked up per checkout.

### Use case: Apps receive events as webhooks

```sql
CREATE TABLE webhook_subscriptions (
  shop_id    BIGINT,  app_id BIGINT,  topic VARCHAR(64),   -- e.g. orders/create
  url        VARCHAR(2048),  secret_ref VARCHAR(64),
  PRIMARY KEY (shop_id, app_id, topic)
);
```

* The order transaction also inserts an **outbox** row, and change data capture streams it to the event log, partitioned by `shop_id` ([outbox and CDC](supp:topics/messaging-in-depth#cdc-and-the-outbox)). There is no dual write.
* Dispatchers look up subscriptions for `(shop_id, topic)` and enqueue one delivery per subscribed app.
* Delivery workers `POST` the payload with an **HMAC signature** over the body, an event id and a timestamp. They retry failures with exponential backoff for a bounded period, then disable the subscription and notify the developer ([webhooks](supp:topics/api-gateway-graphql-webhooks#webhooks)).
* Delivery is **at least once and not strictly ordered**. Receivers deduplicate by event id and compare an `updated_at` field to discard stale updates.

### Use case: Merchants and apps call the Admin API within limits

Each `(app, shop)` pair gets its own budget. Shopify's documentation describes leaky-bucket limits for most of its APIs, and a calculated query cost for its GraphQL Admin API (see sources). A cost-based limit matters for GraphQL because one query can request thousands of nested objects ([query cost limiting](supp:topics/api-gateway-graphql-webhooks#query-cost-limiting)). The limiter keeps per-key state in Redis and returns `429` with a `Retry-After` header ([rate limiting](supp:rate-limiting), [API rate limiter](supp:problems/api-rate-limiter)).

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Multi-tenant e-commerce: scaled design",
  "nodes": [
    { "id": "shoppers", "type": "client", "label": "Shoppers", "x": 0, "y": 2 },
    { "id": "merchants", "type": "client", "label": "Merchants & Apps", "x": 0, "y": 5 },
    { "id": "cdn", "type": "cdn", "label": "CDN + Edge Cache", "x": 1, "y": 0 },
    { "id": "edge", "type": "lb", "label": "Router + Tenant Limits", "x": 2, "y": 3 },
    { "id": "store", "type": "web", "label": "Storefront (xN)", "x": 4, "y": 0 },
    { "id": "queue", "type": "queue", "label": "Checkout Waiting Room", "x": 4, "y": 2 },
    { "id": "admin", "type": "service", "label": "Admin API (xN)", "x": 4, "y": 5 },
    { "id": "checkout", "type": "service", "label": "Checkout (xN)", "x": 6, "y": 2 },
    { "id": "gate", "type": "cache", "label": "Stock Gate (Redis)", "x": 6, "y": 0 },
    { "id": "pods", "type": "sql", "label": "Pods 1..N (MySQL)", "x": 8, "y": 2 },
    { "id": "psp", "type": "external", "label": "Payment Providers", "x": 8, "y": 0 },
    { "id": "log", "type": "stream", "label": "Event Log (Kafka)", "x": 6, "y": 6 },
    { "id": "hooks", "type": "worker", "label": "Webhook Workers", "x": 8, "y": 6 },
    { "id": "apps", "type": "external", "label": "App Endpoints", "x": 9, "y": 7 }
  ],
  "edges": [
    { "from": "shoppers", "to": "cdn", "label": "pages" },
    { "from": "cdn", "to": "edge", "label": "miss" },
    { "from": "shoppers", "to": "edge", "label": "checkout" },
    { "from": "merchants", "to": "edge", "label": "Admin API" },
    { "from": "edge", "to": "store" },
    { "from": "edge", "to": "queue", "label": "checkout" },
    { "from": "edge", "to": "admin" },
    { "from": "queue", "to": "checkout", "label": "admitted" },
    { "from": "checkout", "to": "gate", "label": "pre-check" },
    { "from": "checkout", "to": "pods", "label": "reserve" },
    { "from": "checkout", "to": "psp", "label": "charge" },
    { "from": "store", "to": "pods", "label": "replica reads" },
    { "from": "admin", "to": "pods" },
    { "from": "pods", "to": "log", "label": "CDC" },
    { "from": "log", "to": "hooks" },
    { "from": "hooks", "to": "apps", "label": "signed POST" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** Benchmark, find the bottleneck, fix it, repeat.

**1. Storefront reads under a flash sale.** 33,000 requests per second for one shop must not reach its pod.

* Product and collection pages are identical for all shoppers, so cache them at the [CDN](supp:topics/cdn-in-depth) with short TTLs and **purge by tag** (`shop:123`, `product:456`) when the merchant edits something. Use request collapsing so that a purge does not stampede the origin.
* Keep per-shopper data (cart count, login) out of the cached HTML and load it with a small client-side request.
* Behind the edge, render from a per-pod cache of catalogue objects ([distributed caching](supp:topics/distributed-caching)) and from replicas.
* Show stock status ("sold out") from the stock gate below, so pages stay cacheable while availability is near real time.

**2. Checkout on one hot SKU.** 16,700 attempts per second on one `inventory_levels` row would serialize on its lock. Each transaction holds that lock for at least one commit, so the row can absorb perhaps a few thousand updates per second (an assumption: measure it on your hardware). The layers, from the outside in:

* **Waiting room.** At the edge, admit shoppers into checkout at a rate the pod can handle. Everyone else gets a queue position and a signed, expiring admission token. This turns a spike into a steady flow ([back pressure](#back-pressure)).
* **Stock gate.** Before the database transaction, `DECRBY` a Redis counter that was loaded with the available stock. A negative result means sold out: add the quantity back (`INCRBY`) and reject immediately, without touching MySQL. Only about 10,000 winners reach the database. Redis is a **filter, not the truth**: the conditional `UPDATE` still guards against overselling. A gate that drifts (for example after a failover) is reloaded from the database. The cost of drift is turning away a few buyers who could have been served, never overselling.
* **Split hot rows** (an alternative): spread one SKU's stock over N bucket rows and reserve from a random bucket, falling back to others when it is empty. This gives N times the throughput, but "sold out" becomes "every bucket is empty", which needs care.

**3. Noisy neighbours.** One tenant must not exhaust shared capacity.

* **Per-tenant limits at the edge** for storefront, checkout and Admin API traffic, per shop and per `(app, shop)` ([token bucket](supp:rate-limiting#token-bucket)).
* **Bulkheads.** Pods isolate database load. Application worker pools and background job queues keep separate capacity per pod and enforce a fair share per shop, so one shop's 2-million-row product import does not starve everyone else's order emails ([bulkheads](supp:resilience-patterns#bulkheads)).
* **Load shedding by priority.** Under overload, protect checkout first, then storefront, then Admin API and webhooks ([load shedding](supp:resilience-patterns#load-shedding-and-graceful-degradation)).
* **Webhook isolation.** A slow app endpoint gets its own concurrency cap and a circuit breaker, so it fills its own queue, not the shared one.

**4. Pod capacity and growth.** New shops go to the least-loaded pod. A pod scales up with bigger hardware and replicas, and out by creating new pods ([partitioning in depth](supp:topics/partitioning-in-depth)). Because a pod is self-contained, it can also fail over to another data centre as a unit ([multi-region](supp:multi-region-and-disaster-recovery)).

**5. Moving a big merchant between pods.** A shop that outgrows a busy pod (or deserves its own) must move without downtime. Shopify's shard-balancing write-up describes this sequence, which uses its open-source **Ghostferry** tool for MySQL:

1. **Copy:** batch-copy every row `WHERE shop_id = ?` from the source pod to the target. At the same time, **tail the source's binlog**, filter it to this shop, and replay its changes on the target. The shop stays live throughout.
2. **Catch up:** wait until the replication lag is close to zero.
3. **Cut over:** take a per-shop writer lock (Shopify uses a Redis-backed multi-reader/single-writer lock that every shop-scoped request and job holds as a reader), wait for in-flight readers to drain, apply the remaining binlog events, and update `shops.pod_id` in the routing database. A flag in a cached routing table would not be enough: in-flight requests or servers with a stale cache could still write to the source after the final binlog position.
4. **Resume:** release the lock. Routers, after their cached routing entries are invalidated, now send traffic to the target pod.
5. **Verify and prune:** compare the copies, confirm no queries for the shop still reach the source pod, then delete the shop's rows from the source pod.

If the writer lock is not acquired in time, the move fails rather than freezing the shop (Shopify's post); our design then retries later. Non-MySQL state such as Redis keys must be copied or rebuilt as well (our addition; the post does not cover it). General resharding steps are in [resharding a live system](supp:topics/partitioning-in-depth#resharding-a-live-system-step-by-step).

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **Why not one database per merchant?** Millions of databases are expensive to run, migrate and back up. Pods of many shops share hardware efficiently, and a large merchant can still get a pod to itself.
* **How do you run a schema migration across all pods?** Roll it out pod by pod with online schema-change tooling, keeping the application compatible with both the old and new schema until every pod is done.
* **How do you keep the inventory gate and the database in sync after a crash?** Treat the gate as a cache: reload it from `inventory_levels.available` (which already excludes held stock); the database stays authoritative.
* **What about multi-location inventory?** Reserve per `(variant, location)` and let a routing rule pick the location; the conditional decrement is unchanged.
* **How do you stop one app from flooding a shop's API?** Per-`(app, shop)` buckets plus a cost-based limit for GraphQL; abusive apps can be suspended.
* **How would you go multi-region?** Home each pod in one region with a standby in another. Pods move as a unit, and shoppers far away get edge caching for reads.

### Common mistakes

* A shared database with no tenant key in the primary key, which makes per-tenant moves and isolation impossible.
* `SELECT stock` then `UPDATE stock` in two steps (check-then-act), which oversells under concurrency.
* Letting a flash sale hit the database directly instead of absorbing it with edge caching, a waiting room and a stock gate.
* Calling the payment provider without an idempotency key, or trusting only the synchronous response and ignoring the provider's webhooks.
* Delivering webhooks synchronously inside the checkout transaction.
* Global rate limits only, so one tenant's burst consumes everyone's capacity.

## Source(s) and further reading

* [Shopify Engineering: A Pods Architecture To Allow Shopify To Scale](https://shopify.engineering/a-pods-architecture-to-allow-shopify-to-scale)
* [Shopify Engineering: Shard Balancing: Moving Shops Confidently with Zero-Downtime at Terabyte-scale](https://shopify.engineering/mysql-database-shard-balancing-terabyte-scale)
* [Ghostferry (Shopify, open source)](https://github.com/Shopify/ghostferry)
* [Shopify API limits](https://shopify.dev/docs/api/usage/rate-limits)
* [Stripe API: Idempotent requests](https://docs.stripe.com/api/idempotent_requests)
* [Design a Payment System](supp:problems/payment-system), [Design a Movie Ticket Booking System](supp:problems/ticket-booking) and [API Gateways, GraphQL and Webhooks](supp:topics/api-gateway-graphql-webhooks)
