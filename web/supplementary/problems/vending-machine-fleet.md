# Design a Vending Machine Fleet Management System

*An operator runs tens of thousands of vending machines, each with a small computer and a cellular modem. From one console they want to see what every machine sold, what is running low and which machines are broken or too warm; to change prices remotely; to take card and phone payments; and to send drivers to refill machines before they run empty. Design the cloud backend for that fleet. The software inside one machine (its classes and state machine) is a low-level design topic, covered in the [vending machine OOD problem](supp:ood/vending-machine). Here the machine is a device on an unreliable network, and the hard parts are connectivity, versioned remote configuration, offline-tolerant payments and trustworthy data.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Machine** reports heartbeats, sales and inventory levels; nothing is lost or counted twice when its connection drops (store-and-forward)
* **Operator** sees each machine's live status (online, faults, stock) and is **alerted** to faults
* **Operator** changes prices and planograms (which product sits in which slot) remotely; every machine converges on the right **version**, with staged rollout and rollback
* **Customer** pays by card or mobile wallet; payments are authorised online, with a **bounded offline fallback**
* **Service** produces daily restock routes and pick lists from inventory forecasts
* **Service** keeps telemetry history for analysis (sales trends, temperature logs)
* **Service** authenticates every machine with its own certificate and lets it touch only its own data

#### Out of scope

* The machine's internal control logic (dispensing, coin handling, its state machine): an LLD topic
* Firmware update pipelines (a follow-up question)
* The card processor's internals and the operator's accounting ledger ([payment system](supp:problems/payment-system))
* Warehouse stock, purchasing, and the full vehicle-routing algorithm
* Customer accounts and loyalty programmes

### Constraints and assumptions

#### State assumptions

* **50,000** machines across several operators (multi-tenant), each with an always-on cellular modem that sometimes loses coverage
* Each machine sends a **status heartbeat every 60 seconds** (~300 bytes: temperature, door, cash box, signal strength, error codes)
* **40 sales** per machine per day on average; a sale event is ~500 bytes
* A full **inventory snapshot** every 15 minutes (~1 KB for ~60 slots)
* **70%** of sales are cashless; each needs an online authorisation (~1 KB stored per transaction)
* Sales peak at lunchtime at **4×** the daily average
* Raw telemetry kept 90 days, hourly rollups 2 years; sales are financial records kept 7 years
* A card authorisation must answer within **~5 seconds** or the customer walks away

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Heartbeats: 50,000 × 1,440 per day = 72 million per day → 72,000,000 / 86,400 ≈ **833 per second**, flat all day
* Sales: 50,000 × 40 = 2 million per day ≈ **23 per second**; lunchtime peak ≈ 93 per second
* Inventory snapshots: 50,000 × 96 = 4.8 million per day ≈ **56 per second**
* Card authorisations: 70% × 2 million = 1.4 million per day ≈ **16 per second**; peak ≈ 65 per second
* All upstream messages, MQTT plus payment calls: 72 + 2 + 4.8 + 1.4 + 1.4 (captures) ≈ 82 million per day ≈ **950 per second**
* Storage per day
    * Heartbeats 72 million × 300 B = 21.6 GB; snapshots 4.8 million × 1 KB = 4.8 GB
    * Sales 2 million × 500 B = 1 GB; payments 1.4 million × 1 KB = 1.4 GB
    * Total ≈ **28.8 GB per day raw**, ≈ 10.5 TB per year
* Retention: raw telemetry 26.4 GB × 90 days ≈ 2.4 TB before compression (time-series stores typically compress repetitive telemetry several-fold); sales and payments 2.4 GB × 365 × 7 ≈ **6.1 TB** over 7 years
* Inbound bandwidth: 28.8 GB / 86,400 s ≈ 333 KB/s ≈ **2.7 Mbit/s**, small for the backend
* Per machine: 28.8 GB / 50,000 ≈ 576 KB per day ≈ **17 MB per month** of payload on a cellular data plan, so per-message protocol overhead matters on the device side

The traffic is modest. The difficulty is that **devices go offline, retry and reconnect all at once**, that money changes hands on them, and that one leaked credential must not compromise the fleet.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Vending fleet: high-level design",
  "nodes": [
    { "id": "vm", "type": "client", "label": "Vending Machines", "x": 0, "y": 3 },
    { "id": "broker", "type": "queue", "label": "MQTT Broker (mTLS)", "x": 2, "y": 3 },
    { "id": "config", "type": "service", "label": "Config Service", "x": 4, "y": 1 },
    { "id": "log", "type": "stream", "label": "Event Log", "x": 4, "y": 3 },
    { "id": "pay", "type": "service", "label": "Payment Service", "x": 2, "y": 6 },
    { "id": "psp", "type": "external", "label": "Card Processor", "x": 4, "y": 6 },
    { "id": "tsdb", "type": "nosql", "label": "Time-series DB", "x": 6, "y": 1 },
    { "id": "fleet", "type": "sql", "label": "Fleet & Sales DB", "x": 6, "y": 3 },
    { "id": "alerts", "type": "monitor", "label": "Alert Engine", "x": 6, "y": 5 },
    { "id": "planner", "type": "worker", "label": "Restock Planner", "x": 8, "y": 3 },
    { "id": "ops", "type": "client", "label": "Operators / Drivers", "x": 9, "y": 5 }
  ],
  "edges": [
    { "from": "vm", "to": "broker", "label": "telemetry, sales" },
    { "from": "config", "to": "broker", "label": "desired config" },
    { "from": "broker", "to": "log" },
    { "from": "vm", "to": "pay", "label": "HTTPS authorise" },
    { "from": "pay", "to": "psp" },
    { "from": "log", "to": "tsdb" },
    { "from": "log", "to": "fleet", "label": "sales, state" },
    { "from": "log", "to": "alerts" },
    { "from": "fleet", "to": "planner", "label": "inventory" },
    { "from": "alerts", "to": "ops", "label": "tickets" },
    { "from": "planner", "to": "ops", "label": "routes" }
  ]
}
```

* Each machine keeps one long-lived **MQTT** connection over mutual TLS to the **broker**. MQTT suits this: a small binary header, a persistent connection the server can push on, per-message acknowledgements (QoS 1), and a "last will" message when a client vanishes.
* The broker copies every device message onto a durable **Event Log** (Kafka or similar), keyed by `machine_id`. Consumers write telemetry to a **time-series database**, sales and current state to a relational **Fleet & Sales DB**, and evaluate fault rules in the **Alert Engine**.
* The **Config Service** stores versioned price and planogram documents and tells each machine which version to run.
* Card payments go over HTTPS to a separate **Payment Service**: a request with a deadline, isolated from bulk telemetry.
* A nightly **Restock Planner** produces routes and pick lists for drivers.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Machine reports heartbeats, sales and inventory, even while offline

**Topics.** Each machine publishes only under its own prefix, which makes access control simple (see the security use case):

```text
fleet/{operator_id}/{machine_id}/status      every 60 s, QoS 0 (the next one replaces it)
fleet/{operator_id}/{machine_id}/events      sales, faults, restocks: QoS 1, journaled
fleet/{operator_id}/{machine_id}/inventory   snapshot every 15 min, QoS 1
fleet/{operator_id}/{machine_id}/config      subscribed by the machine, retained message
fleet/{operator_id}/{machine_id}/ack         subscribed by the machine: acked_upto from the cloud
```

**Store-and-forward.** The machine appends every sale, fault and restock to a **journal** in flash with a per-machine sequence number and publishes with QoS 1. A broker's PUBACK only means the broker has the message, not that it is stored durably, so the machine deletes an entry only after the **cloud** confirms it: the sales writer, after its idempotent insert, publishes `acked_upto` on the machine's own `ack` topic (alternatively, a broker that sends PUBACK only after the event is persisted to Kafka gives the same guarantee). Delivery is at-least-once: a lost acknowledgement means a resend, so the cloud must be **idempotent on `(machine_id, boot_epoch, seq)`** ([delivery semantics](supp:topics/messaging-in-depth#delivery-semantics-where-duplicates-and-losses-come-from)). The key must survive a board replacement or a flash wipe, which restart the counter at 1 and would otherwise make new sales look like duplicates: `boot_epoch` is issued by the cloud and bumped whenever the journal starts fresh (or keep the counter in the secure element, where it never resets). Sales are 40 × 500 B = 20 KB per day, so a month offline fits easily. Heartbeats are not journaled; while offline the device keeps hourly summaries (minimum and maximum temperature, door openings).

```python
def flush(journal, publish, acked_upto):
    """Device side: resend every unacknowledged event in order.
    Returns the new acknowledged watermark; events up to it can be deleted."""
    for seq, event in journal:
        if seq <= acked_upto:
            continue
        if not publish(seq, event):      # no cloud ack: connection lost, retry later
            break
        acked_upto = seq
    return acked_upto


class Ingest:
    """Cloud side: idempotent on (machine_id, boot_epoch, seq), like the sales
    primary key."""

    def __init__(self):
        self.stored = {}

    def receive(self, machine_id, boot_epoch, seq, event):
        key = (machine_id, boot_epoch, seq)
        if key in self.stored:
            return "duplicate"
        self.stored[key] = event
        return "stored"


if __name__ == "__main__":
    ingest = Ingest()
    journal = [(1, {"slot": "A1", "cents": 180}),
               (2, {"slot": "B4", "cents": 250}),
               (3, {"slot": "A1", "cents": 180})]
    lost_acks = {2}                      # seq 2 is stored, but the cloud's ack is lost

    def publish(seq, event):
        ingest.receive("vm-04812", 1, seq, event)
        if seq in lost_acks:
            lost_acks.discard(seq)
            return False
        return True

    acked = flush(journal, publish, acked_upto=0)
    assert acked == 1                    # device keeps 2 and 3 in its journal
    acked = flush(journal, publish, acked)   # after reconnecting
    assert acked == 3
    assert len(ingest.stored) == 3       # seq 2 was sent twice, stored once
    assert sum(e["cents"] for e in ingest.stored.values()) == 610
    # After a flash wipe the counter restarts at 1 under a new boot epoch.
    assert ingest.receive("vm-04812", 2, 1, {"slot": "C2", "cents": 120}) == "stored"
```

**Data model.** The primary key on `sales` does the deduplication; both clocks are kept because a machine's clock can drift while offline.

```sql
CREATE TABLE machines (
  machine_id        VARCHAR(32) PRIMARY KEY,   -- also the certificate subject
  operator_id       BIGINT      NOT NULL,
  site_id           BIGINT      NOT NULL,      -- address, opening hours, location
  status            VARCHAR(10) NOT NULL,      -- ACTIVE, RETIRED, REVOKED
  desired_config    BIGINT,                    -- config document it should run
  desired_gen       INT         NOT NULL DEFAULT 0,
  reported_config   BIGINT,                    -- config document it runs
  last_seen_at      TIMESTAMPTZ
);

CREATE TABLE sales (
  machine_id     VARCHAR(32) NOT NULL,
  boot_epoch     INT         NOT NULL,         -- bumped when the journal starts fresh
  seq            BIGINT      NOT NULL,         -- device journal sequence number
  sold_at        TIMESTAMPTZ NOT NULL,         -- device clock
  received_at    TIMESTAMPTZ NOT NULL,         -- server clock
  slot           VARCHAR(4)  NOT NULL,
  product_id     BIGINT      NOT NULL,
  price_cents    INT         NOT NULL,
  config_id      BIGINT      NOT NULL,         -- which price list was in force
  payment        VARCHAR(12) NOT NULL,         -- CASH, CARD, CARD_OFFLINE, APP
  payment_txn_id VARCHAR(40),
  PRIMARY KEY (machine_id, boot_epoch, seq)
);

CREATE TABLE slot_inventory (
  machine_id VARCHAR(32), slot VARCHAR(4), product_id BIGINT,
  on_hand INT, capacity INT, updated_at TIMESTAMPTZ,
  PRIMARY KEY (machine_id, slot)
);
```

Telemetry goes to the time-series database as `machine_status{operator_id, machine_id} temp_c=4.2 door_open=0 cash_box_pct=63 rssi_dbm=-87`: 50,000 machines × about 10 fields = 500,000 series, a small load ([storing time series](supp:problems/metrics-monitoring#use-case-service-stores-time-series-durably)).

**Heartbeats and liveness.** Every status message updates `last_seen_at`. The machine also registers an MQTT **will** message; the broker publishes it if the connection dies without a clean disconnect, and MQTT 5's Will Delay Interval lets a short coverage gap pass unnoticed, provided the session outlives the delay (a Session Expiry Interval longer than the Will Delay) and the machine reconnects with Clean Start = 0 to resume it. Offline is not a fault (the machine still sells for cash), so the Alert Engine raises "offline" only after 30 silent minutes during opening hours: the usual trade-off between detection speed and false alarms ([heartbeats](supp:topics/membership-and-discovery#failure-detection-with-heartbeats), [timeouts](supp:topics/membership-and-discovery#timeouts-detection-speed-vs-false-positives)).

### Use case: Operator updates prices and planograms

Configuration follows the **desired state / reported state** pattern used by AWS IoT device shadows and Azure IoT Hub device twins. A config document is **immutable** and identified by `config_id`, so "what was machine X charging at 14:05?" always has an answer. Documents are **shared**: one per price group and planogram, used by every machine in that group, so a CDN can cache them; each machine gets only a small pointer to its document (step 2 below). A shared document:

```json
{ "config_id": 9123, "price_group": "offices-munich", "planogram_id": 77,
  "effective_at": "2026-12-15T06:00:00+01:00",
  "slots": { "A1": { "product": 501, "price_cents": 180, "capacity": 8 },
             "B4": { "product": 733, "price_cents": 250, "capacity": 6 } },
  "offline_limits": { "per_txn_cents": 500, "total_cents": 5000 },
  "card_denylist_version": 42 }
```

The document's hash lives in the pointer, not in the document, because a document cannot contain its own hash (a detached signature works too).

1. The operator edits a price list. The Config Service writes a new shared document for each affected price group, then sets `desired_config` and `desired_gen = desired_gen + 1` on the machines that use it, for a **canary** group (say 1% of machines) first.
2. It publishes a small **retained** pointer on each machine's `config` topic: `{config_id, generation, url, sha256}`. The broker hands a retained message to a client when it subscribes, so the machine subscribes on every connect (or the pointer is also published at QoS 1 into its persistent session): a resumed persistent session keeps its old subscription, so without one of these the machine never sees the retained message again. Either way, offline machines catch up on reconnect.
3. The machine downloads the document, verifies the hash, and applies it **between vends**. It ignores any message with a lower `generation` than the one applied, so a delayed old message cannot roll it back.
4. It reports `reported_config` in its next status message. The console shows convergence ("9,412 of 9,500 machines updated"), and the rollout widens if canary sales and errors look normal.
5. **Rollback** points `desired_config` at the previous document with a new, higher generation.

A planogram change also needs new products in the slots, so that document stays **pending** until the driver confirms the restock on site. Every sale records `config_id`, so revenue reports stay correct mid-rollout.

### Use case: Customer pays by card or mobile wallet

The certified card reader encrypts card data at the point of tap (point-to-point encryption), so the machine and our backend handle only an encrypted blob or token, which keeps them out of the heaviest PCI DSS scope. Mobile wallets are tokenised contactless cards and follow the same path. The flow is **authorise, vend, then capture**, so nobody is charged for a jammed spiral:

```text
POST /v1/payments/authorize      (mTLS, from the machine)
{ "txn_id": "vm-04812-t000731", "amount_cents": 180, "card": "<P2PE blob>" }
→ 200 { "status": "APPROVED", "auth_id": "a_91c…" }

POST /v1/payments/vm-04812-t000731/capture   { "amount_cents": 180 }  -- drop sensor saw the item
POST /v1/payments/vm-04812-t000731/void      { "reason": "VEND_FAILED" }
```

* `txn_id` is generated on the machine and is the **idempotency key**: a retried authorise returns the original answer instead of placing a second hold ([idempotency](supp:distributed-transactions-and-idempotency#idempotency)).
* Captures and voids are journaled like sales, so they can arrive late. A reconciliation job voids authorisations that have neither a capture nor a void after a window longer than the expected offline period (for example 24 hours, within the authorisation's validity), and accepts late captures until then.

**Offline fallback.** If the authorise call fails or misses the deadline, the machine may accept the card **offline**, within limits set in config:

| Check | Example limit (assumption) |
|---|---|
| Amount of this sale | ≤ 5.00 |
| Total unauthorised value on this machine during this outage | ≤ 50.00 |
| Card not on the deny list shipped with config | required |
| Same card offline on this machine today | at most once |

With point-to-point encryption the machine cannot read the card number, so for the deny-list and once-per-day checks the reader supplies a card fingerprint (a hashed PAN or a payment account reference). The encrypted transaction is journaled and submitted on reconnect. Some will be declined; that loss is the price of selling during outages, capped at 50.00 per machine per outage, and declined cards join the deny list. Card schemes and acquirers set their own offline rules, so real limits come from the payment contract. Ledger and settlement are the [payment system](supp:problems/payment-system) problem.

### Use case: Service alerts on faults

The Alert Engine consumes the Event Log, partitioned by `machine_id` so each machine's events arrive in order. It has two kinds of rule:

* **Reported faults**: motor jam, coin or note acceptor error, card reader offline, door open outside service hours, temperature above a threshold for a sustained time (for example above 8 °C for 15 minutes in a chilled machine, an assumption to replace with the operator's food-safety rules).
* **Inferred faults**: no heartbeat during opening hours, or **zero sales for twice the usual gap** at a busy machine, which catches failures the machine does not report, such as a broken selection panel.

Alerts are deduplicated per `(machine_id, fault_type)` and resolve automatically when the condition clears, with hysteresis so a temperature hovering at the threshold does not flap. Faults become technician tickets; "sold out" and "cash box full" go to the restock planner instead of paging anyone.

### Use case: Service plans restock routes

Every night the planner forecasts each slot's sales rate (an exponentially weighted average, ideally with a day-of-week factor, since office machines sell little at weekends) and decides which machines cannot wait for the next pass:

```python
def daily_rate(history, alpha=0.3):
    """Exponentially weighted average of units sold per day (oldest first)."""
    rate = history[0]
    for units in history[1:]:
        rate = alpha * units + (1 - alpha) * rate
    return rate


def needs_visit(slots, days_until_next_pass, min_fill=0.4):
    """slots: (on_hand, capacity, daily history). Visit now if a slot would sell
    out before the next chance to visit, or the machine is under min_fill full."""
    fill = sum(s[0] for s in slots) / sum(s[1] for s in slots)
    for on_hand, _capacity, history in slots:
        rate = daily_rate(history)
        if rate > 0 and on_hand / rate < days_until_next_pass:
            return True
    return fill < min_fill


if __name__ == "__main__":
    busy = [(3, 8, [4, 5, 4, 6, 5]), (7, 8, [1, 0, 1, 1, 0])]
    quiet = [(6, 8, [1, 1, 0, 1, 1]), (7, 8, [0, 1, 0, 0, 1])]
    assert needs_visit(busy, days_until_next_pass=2)       # slot 1 empties in ~0.6 days
    assert not needs_visit(quiet, days_until_next_pass=2)  # 13/16 full, slow sellers
    assert needs_visit([(1, 8, [0, 0]), (2, 8, [0, 0])], 2)  # 3/16 full
```

Nearby machines that are getting low are added if they fit. The planner then solves a **vehicle routing problem** per depot (van capacity, driver hours, opening times) with a heuristic solver such as Google OR-Tools; near-optimal is enough. The output is a route and a **pick list** per machine (slot A1: 5 × water) for loading the van. A driver's restock confirmation resets `slot_inventory` to counted quantities, correcting any drift.

### Use case: Service authenticates every machine

* **Per-device identity.** At installation the machine generates a key pair inside a secure element (the private key cannot be read out) and gets an X.509 certificate from the operator's private CA, with `machine_id` as the subject. A shared password baked into firmware would expose the whole fleet once extracted from one stolen machine.
* **Mutual TLS.** The broker and the Payment Service map the client certificate to `machine_id`. Broker ACLs let a machine publish only under `fleet/{its operator}/{its id}/` and subscribe only to its own config and ack topics ([service-to-service authentication](supp:authentication-and-authorization#service-to-service-authentication)).
* **Revocation and rotation.** A stolen machine is set to `REVOKED` in the registry. The broker checks that status on every connect, the registry also tells the broker to disconnect a session that is already live, and the Payment Service checks the same status on every request. Certificates are renewed over the authenticated connection before they expire.
* **Signed content.** Config documents (against the pointer's hash or a detached signature) and firmware are verified before they are applied.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Vending fleet: scaled design",
  "nodes": [
    { "id": "vm", "type": "client", "label": "Vending Machines", "x": 0, "y": 3 },
    { "id": "cdn", "type": "cdn", "label": "CDN (config files)", "x": 1, "y": 0 },
    { "id": "broker", "type": "queue", "label": "MQTT Broker Cluster", "x": 2, "y": 3 },
    { "id": "registry", "type": "sql", "label": "Device Registry", "x": 2, "y": 1 },
    { "id": "store", "type": "object-store", "label": "Config Documents", "x": 3, "y": 0 },
    { "id": "config", "type": "service", "label": "Config Service", "x": 5, "y": 0 },
    { "id": "log", "type": "stream", "label": "Kafka (by machine)", "x": 4, "y": 3 },
    { "id": "pay", "type": "service", "label": "Payment Service (xN)", "x": 2, "y": 6 },
    { "id": "psp", "type": "external", "label": "Acquirer / PSP", "x": 4, "y": 6 },
    { "id": "tsdb", "type": "nosql", "label": "Time-series DB", "x": 6, "y": 2 },
    { "id": "fleet", "type": "sql", "label": "Sales & Fleet DB", "x": 6, "y": 4 },
    { "id": "alerts", "type": "monitor", "label": "Alert Engine", "x": 6, "y": 6 },
    { "id": "planner", "type": "worker", "label": "Forecast & Routing", "x": 8, "y": 4 },
    { "id": "ops", "type": "client", "label": "Ops Console / Drivers", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "vm", "to": "broker", "label": "MQTT over mTLS" },
    { "from": "broker", "to": "registry", "label": "auth on connect" },
    { "from": "cdn", "to": "vm", "label": "config download" },
    { "from": "store", "to": "cdn" },
    { "from": "config", "to": "store", "label": "new versions" },
    { "from": "config", "to": "broker", "label": "desired version" },
    { "from": "broker", "to": "log" },
    { "from": "vm", "to": "pay", "label": "authorise" },
    { "from": "pay", "to": "psp" },
    { "from": "pay", "to": "fleet", "label": "transactions" },
    { "from": "log", "to": "tsdb" },
    { "from": "log", "to": "fleet" },
    { "from": "log", "to": "alerts" },
    { "from": "fleet", "to": "planner" },
    { "from": "alerts", "to": "ops" },
    { "from": "planner", "to": "ops" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!** At 950 messages per second nothing is overloaded on an average day; the bottlenecks are bursts and failures.

**1. Reconnect storms.** A broker deploy or a carrier outage disconnects thousands of machines, and they all come back at once: up to 50,000 mutual-TLS handshakes plus their backlogs.

* Devices reconnect with **exponential backoff and full jitter** ([retries](supp:resilience-patterns#retries-with-exponential-backoff-and-jitter)); spread over 5 minutes, 50,000 handshakes become ~170 per second.
* Run several broker nodes behind a layer 4 load balancer; machines keep a list of endpoints, so losing a node only moves its connections.
* Flush faults and sales first, summaries next. After a 2-hour fleet-wide outage the sales backlog is 50,000 × 40 × 2 / 24 ≈ 167,000 events, which Kafka absorbs easily while consumers catch up at their own pace ([back pressure](supp:topics/messaging-in-depth#backpressure)).

**2. The event pipeline.** Partitioning by `machine_id` keeps each machine's events in order while consumers scale out, and each consumer (time-series writer, sales writer, state updater, alert engine) has its own consumer group, so a slow one does not hold up the others ([consumer groups](supp:topics/messaging-in-depth#ordering-partitions-and-consumer-groups)). Unparseable messages from buggy firmware go to a dead-letter topic instead of blocking the partition ([poison messages](supp:topics/messaging-in-depth#retries-backoff-dead-letter-queues-and-poison-messages)).

**3. Time-series storage.** Write telemetry into compressed, time-partitioned chunks and keep hourly rollups (min, max, average), so raw chunks can be dropped whole after 90 days ([LSM-trees](supp:storage-engines-and-indexes#lsm-trees)). Sales and payments go to the relational database, partitioned by month and operator, with old months archived for the 7-year requirement ([partitioning](supp:topics/partitioning-in-depth)).

**4. Dashboard reads.** Listing 2,000 machines with their state must not scan telemetry for latest points. The state updater keeps a **current-state** row per machine (last seen, open faults, fill level, reported config), read through a cache ([cache-aside](#cache-aside)); its ~833 writes per second can be batched.

**5. Config fan-out.** A fleet-wide price change means up to 50,000 downloads, but of only a few shared documents (one per price group and planogram). The MQTT pointer carries only id, generation, URL and hash; documents sit in object storage behind a [CDN](supp:topics/cdn-in-depth), which serves almost every download from cache, and staged rollout spreads the load.

**6. Payment availability.** The payment path is small (65 per second at peak) but customer-facing: its own service in several availability zones, with strict timeouts and a [circuit breaker](supp:resilience-patterns#circuit-breakers) in front of the acquirer. When the acquirer is down, offline limits bound the risk.

**7. Multi-tenancy.** `operator_id` is in every topic, key and table, which gives per-operator access control and lets a large operator move to its own broker and database shard.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you ship firmware updates?** The same desired/reported mechanism with signed images, A/B partitions so a bad image boots back to the old one, and a staged rollout that halts if updated machines stop sending heartbeats.
* **Why MQTT and not plain HTTPS?** HTTPS cannot push config without polling, and a fresh TLS handshake per request costs more cellular data than the payload; a persistent MQTT session gives push, acknowledgements and the last will.
* **What if a machine's clock is wrong?** Order and deduplicate by device sequence number, store device and server time, and resynchronise the clock on connect.
* **How do app payments work when the machine is offline?** The phone is usually online: the backend signs a short-lived, single-use vend credit, the phone passes it over Bluetooth or QR code, and the machine verifies the signature offline.
* **How would you support time-of-day pricing?** Put the price schedule in the config document and evaluate it on the machine's clock, so it works offline.
* **What changes at 500,000 machines?** More broker nodes, Kafka partitions and state-store shards; machines are independent, so the design scales linearly.

### Common mistakes

* Designing the classes and state machine of one machine instead of the fleet backend.
* Assuming connectivity: dropping events while offline, or double-counting them on retry because there is no per-device sequence number.
* Paging someone every time a machine loses coverage for a minute.
* Pushing a new price list to every machine at once with no version, no acknowledgement and no rollback.
* Capturing the payment before the vend succeeds, retrying an authorisation without an idempotency key, or accepting cards offline without limits.
* Baking one shared credential into all firmware.
* Keeping sales only in the time-series store with its 90-day retention.

## Source(s) and further reading

* [MQTT Version 5.0 (OASIS standard)](https://docs.oasis-open.org/mqtt/mqtt/v5.0/mqtt-v5.0.html) and [MQTT on Wikipedia](https://en.wikipedia.org/wiki/MQTT)
* [AWS IoT Device Shadow service](https://docs.aws.amazon.com/iot/latest/developerguide/iot-device-shadows.html)
* [Azure IoT Hub device twins](https://learn.microsoft.com/en-us/azure/iot-hub/iot-hub-devguide-device-twins)
* [AWS IoT X.509 client certificates](https://docs.aws.amazon.com/iot/latest/developerguide/x509-client-certs.html)
* [RFC 8446: TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446)
* [PCI Security Standards Council (PCI DSS, P2PE)](https://www.pcisecuritystandards.org/)
* [Google OR-Tools: vehicle routing](https://developers.google.com/optimization/routing) and [Vehicle routing problem](https://en.wikipedia.org/wiki/Vehicle_routing_problem)
* [Planogram](https://en.wikipedia.org/wiki/Planogram) and [Exponential smoothing](https://en.wikipedia.org/wiki/Exponential_smoothing)
* [Heartbeats, Service Discovery and Gossip](supp:topics/membership-and-discovery) and [Message Queues, Pub/Sub and Change Data Capture](supp:topics/messaging-in-depth)
