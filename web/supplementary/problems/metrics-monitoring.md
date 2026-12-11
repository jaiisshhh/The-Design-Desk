# Design a Metrics Monitoring and Alerting System

*Thousands of services and machines continuously report numbers: request rates, error counts, latency histograms, CPU and queue depth. Engineers need to graph any of them over minutes or months, and the system must wake someone up within a minute or two when users are affected, without paging them for noise. This problem asks you to design the metrics pipeline behind tools such as Prometheus, Datadog or Grafana Mimir: collection, a time-series database, a query layer and an alerting engine. The [observability lesson](supp:observability) explains what to measure; here we build the machine that measures it.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **Service** exposes or sends metrics (counters, gauges, histograms) identified by a name and labels
* **Service** collects metrics from tens of thousands of targets, discovering new targets automatically
* **Service** stores time series durably: raw resolution for 15 days, downsampled for 1 year
* **Engineer** queries and graphs metrics on dashboards (filter by labels, aggregate, compute rates and percentiles)
* **Engineer** defines alert rules; **service** evaluates them continuously and notifies the right on-call team with deduplication, grouping and silencing
* **Service** keeps alerting even when parts of the monitoring system fail, and alerts when monitoring itself is broken

#### Out of scope

* Logs and distributed traces (the other two observability signals)
* Anomaly detection with machine learning
* The dashboard UI itself (we provide its query API)
* Billing and multi-tenant isolation (a follow-up question)

### Constraints and assumptions

#### State assumptions

* **20,000** monitored targets (service instances and hosts), each exposing **500** active time series → **10 million active series**
* Scrape interval **15 seconds**
* A sample is a 64-bit timestamp and a 64-bit float (16 bytes raw)
* Compression in the style of Facebook's Gorilla, which reported an average of about 1.37 bytes per sample; we budget **1.5 bytes per sample**
* About 2,000 dashboards open at peak, 20 panels each, refreshing every 30 seconds
* 50,000 alert rules evaluated every 30 seconds
* Data is written once and never updated; most queries touch the last few hours

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Ingestion: 10,000,000 series / 15 s ≈ **667,000 samples per second**
* Samples per day: 666,667 × 86,400 ≈ **57.6 billion**
* Raw storage per day
    * Uncompressed: 57.6 billion × 16 bytes ≈ 922 GB
    * Compressed: 57.6 billion × 1.5 bytes ≈ **86 GB per day**
    * 15 days of raw data: 86.4 GB × 15 ≈ **1.3 TB**, ≈ 2.6 TB with 2 replicas
* Downsampled data (5-minute resolution, keeping min, max, sum and count)
    * 86,400 / 300 = 288 points per series per day × 4 values = 1,152 values
    * Assuming ~2 bytes per compressed rollup value: 10 million series × 1,152 × 2 bytes ≈ **23 GB per day** ≈ **8.4 TB per year**
* Dashboard queries: 2,000 × 20 / 30 s ≈ **1,333 queries per second**
* Alert evaluations: 50,000 / 30 s ≈ **1,667 rule evaluations per second**

Writes dominate and are extremely regular; reads are bursty (incidents bring everyone to the dashboards at once) and mostly recent.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Metrics monitoring: high-level design",
  "nodes": [
    { "id": "targets", "type": "client", "label": "Service Instances", "x": 0, "y": 2 },
    { "id": "sd", "type": "service", "label": "Service Discovery", "x": 0, "y": 5 },
    { "id": "coll", "type": "worker", "label": "Collectors", "x": 2, "y": 2 },
    { "id": "tsdb", "type": "nosql", "label": "Time-Series DB", "x": 4, "y": 3 },
    { "id": "config", "type": "sql", "label": "Rules & Dashboards", "x": 4, "y": 6 },
    { "id": "query", "type": "service", "label": "Query Service", "x": 6, "y": 2 },
    { "id": "dash", "type": "client", "label": "Dashboards", "x": 8, "y": 1 },
    { "id": "rules", "type": "scheduler", "label": "Rule Evaluator", "x": 6, "y": 5 },
    { "id": "am", "type": "service", "label": "Alert Manager", "x": 8, "y": 5 },
    { "id": "notif", "type": "external", "label": "Pager / Chat / Email", "x": 9, "y": 7 }
  ],
  "edges": [
    { "from": "targets", "to": "coll", "label": "scrape /metrics" },
    { "from": "sd", "to": "coll", "label": "target list" },
    { "from": "coll", "to": "tsdb", "label": "write samples" },
    { "from": "tsdb", "to": "query" },
    { "from": "query", "to": "dash" },
    { "from": "tsdb", "to": "rules", "label": "query" },
    { "from": "config", "to": "rules", "label": "rules" },
    { "from": "rules", "to": "am", "label": "firing alerts" },
    { "from": "am", "to": "notif" }
  ]
}
```

* **Collectors** learn the list of targets from **service discovery** (Kubernetes, Consul, a cloud API) and scrape each target's metrics endpoint every 15 seconds.
* They write samples to the **time-series database (TSDB)**, which is optimized for appending timestamped values and reading ranges of them.
* The **Query Service** evaluates queries for dashboards.
* The **Rule Evaluator** runs every alert rule on a schedule against the same query engine and sends firing alerts to the **Alert Manager**, which deduplicates, groups, silences and routes them to pagers, chat or email.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: Service collects metrics from targets

A time series is identified by its metric name and a set of labels; each scrape adds one sample to it:

```text
http_requests_total{service="checkout", instance="10.0.3.7:8080", method="POST", status="500"}  1027  @1796979600000
└───── name ─────┘ └──────────────────────── labels ─────────────────────────────────────┘  value  timestamp (ms)

series_id = hash(name + sorted label pairs)
```

**Pull or push?**

| | Pull (collector scrapes targets) | Push (targets send to an endpoint) |
|---|---|---|
| Liveness | A failed scrape is itself a signal (`up == 0`) | Silence is ambiguous: dead, or nothing to report? |
| Control of load | Collector sets the pace; a misbehaving client cannot flood it | Needs rate limiting and back pressure at the endpoint |
| Discovery | Needs service discovery to know targets | Targets only need the endpoint address |
| Networks | Collector must reach every target (hard across firewalls, NAT) | Works from anywhere, including short-lived jobs and devices |
| Examples | Prometheus | StatsD, OpenTelemetry push exporters, most SaaS agents |

**Our choice:** pull for long-running services inside our network, plus a **push gateway** for short-lived batch jobs and a push endpoint for things we cannot reach. Both paths feed the same pipeline.

Targets keep counters **cumulative** (a request counter only goes up), so a missed scrape loses resolution but not data: the next scrape still has the full total, and `rate()` handles resets when a process restarts. Collectors are sharded by `hash(target) mod number_of_collectors` and add the `instance` and `job` labels themselves, so targets cannot spoof them.

### Use case: Service stores time series durably

Time-series data has a very particular shape: every series is appended in time order, values change slowly, data is never updated, and old data is deleted wholesale. A general-purpose database wastes most of its machinery on this. A TSDB shard looks like this:

```text
head block (in memory, last ~2 h) ──► WAL on disk for crash recovery
      │ every 2 hours
      ▼
immutable block  [t0, t0 + 2h)
  ├── chunks/       compressed samples, in chunks of up to ~120 samples per series
  ├── index         label pair → postings list (sorted series ids), series id → labels + chunk refs
  └── meta.json     time range, stats
compaction: merges 2 h blocks into progressively larger blocks; retention: deletes whole blocks older than 15 days
```

* **Compression.** Timestamps are stored as *delta of deltas*: with a regular 15 s interval most deltas-of-deltas are 0 and cost a single bit. Values are XOR-ed with the previous value: an unchanged gauge costs one bit, a slowly changing one only a few bits. That is how 16 raw bytes become ~1.5.
* **Inverted index.** To find `http_requests_total{service="checkout", status="500"}` the engine intersects the postings lists for `__name__="http_requests_total"`, `service="checkout"` and `status="500"` — the same idea as a search engine's inverted index ([inverted indexes](supp:storage-engines-and-indexes#inverted-indexes-and-full-text-search)).
* **Retention is cheap** because it deletes whole block directories, never individual rows.
* **Downsampling.** A background job reads finished blocks and writes 5-minute and 1-hour rollup blocks that keep `min`, `max`, `sum` and `count` per interval, so averages and extremes stay correct. Raw blocks are kept 15 days, 5-minute rollups 1 year, 1-hour rollups longer.

Histograms deserve a note: percentiles cannot be averaged across instances, so services export **bucket counters** (`latency_bucket{le="0.1"}`) and the query computes percentiles from summed buckets.

**Cardinality** is the main threat. Every distinct label combination is a new series held in the head block's memory and index. One careless label such as `user_id` can add millions of series. Enforce per-service limits on active series and reject or drop offending labels at ingestion.

### Use case: Engineer queries and graphs metrics

```
GET /api/v1/query_range?query=sum by (service) (rate(http_requests_total{status=~"5.."}[5m]))
                        &start=2026-12-11T10:00:00Z&end=2026-12-11T16:00:00Z&step=30s
→ { "series": [ { "labels": { "service": "checkout" }, "points": [[1796983200, 3.2], …] }, … ] }
```

Execution:

1. Parse the expression; resolve label matchers through the index to a set of series ids.
2. Choose the resolution: raw data for ranges up to ~2 days, 5-minute rollups up to ~30 days, 1-hour beyond. A graph is only ~1,000 pixels wide, so finer data would be wasted.
3. Read and decompress the relevant chunks, compute `rate` per series, then aggregate `sum by (service)`.
4. When series are spread across shards, push the per-shard partial aggregation down and merge results centrally ([scatter-gather](supp:scatter-gather)). Sums and counts merge exactly; percentiles merge through histogram buckets.

### Use case: Service evaluates alert rules and notifies on-call

A rule is a query plus a condition and a duration:

```yaml
- alert: CheckoutHighErrorRate
  expr: |
    sum(rate(http_requests_total{service="checkout", status=~"5.."}[5m]))
      / sum(rate(http_requests_total{service="checkout"}[5m])) > 0.02
  for: 5m
  labels: { severity: page, team: payments }
  annotations:
    summary: "Checkout error rate above 2% for 5 minutes"
```

**Evaluation.** Rules are sharded across evaluators by `hash(rule_id)`. Every 30 seconds each evaluator runs its rules; for each resulting series the alert moves through a small state machine:

```text
inactive ──condition true──► pending ──true for `for` duration──► firing ──condition false──► resolved
                               │                                    
                               └──condition false──► inactive
```

The `for` clause suppresses blips. Firing alerts are re-sent to the Alert Manager periodically (for example every minute) for as long as they fire, so a lost message is simply repeated, and the Alert Manager must treat repeats as the same alert.

**Notification pipeline (Alert Manager).**

* **Deduplicate** by a fingerprint of the alert's labels: the same alert re-sent every 30 s, or by two redundant evaluators, produces one notification.
* **Group** related alerts (same `team` and `service`) and wait briefly (for example 30 s) so one incident with 200 failing instances becomes one page, not 200.
* **Inhibit**: if `DatacenterDown` is firing, suppress the per-host alerts it implies.
* **Silence** alerts matching given labels during maintenance.
* **Route** by labels to receivers (pager for `severity=page`, chat for `severity=ticket`), with repeat intervals and resolve messages.

Prefer alerts on user-facing symptoms and error-budget burn rates over raw causes such as CPU ([alerting](supp:observability#alerting)).

**Who watches the watcher?** A *dead man's switch*: an alert that always fires is sent to an external service, which pages if it *stops* receiving it.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Metrics monitoring: scaled design",
  "nodes": [
    { "id": "targets", "type": "client", "label": "Service Instances", "x": 0, "y": 1 },
    { "id": "jobs", "type": "client", "label": "Short-lived Jobs", "x": 0, "y": 4 },
    { "id": "coll", "type": "worker", "label": "Collector Shards", "x": 2, "y": 1 },
    { "id": "push", "type": "web", "label": "Push Gateway", "x": 2, "y": 4 },
    { "id": "kafka", "type": "stream", "label": "Ingest Stream", "x": 3, "y": 2 },
    { "id": "ingest", "type": "service", "label": "Ingesters (replicated)", "x": 5, "y": 2 },
    { "id": "blocks", "type": "object-store", "label": "Long-term Blocks", "x": 7, "y": 1 },
    { "id": "compactor", "type": "worker", "label": "Compactor/Downsampler", "x": 9, "y": 1 },
    { "id": "qf", "type": "service", "label": "Query Frontend", "x": 7, "y": 4 },
    { "id": "cache", "type": "cache", "label": "Results Cache", "x": 9, "y": 3 },
    { "id": "dash", "type": "client", "label": "Dashboards", "x": 9, "y": 5 },
    { "id": "rules", "type": "scheduler", "label": "Rule Evaluators (HA)", "x": 5, "y": 5 },
    { "id": "am", "type": "service", "label": "Alert Manager Cluster", "x": 7, "y": 6 },
    { "id": "notif", "type": "external", "label": "Pager / Chat / Email", "x": 9, "y": 7 }
  ],
  "edges": [
    { "from": "targets", "to": "coll", "label": "scrape" },
    { "from": "jobs", "to": "push", "label": "push" },
    { "from": "coll", "to": "kafka" },
    { "from": "push", "to": "kafka" },
    { "from": "kafka", "to": "ingest", "label": "by series hash" },
    { "from": "ingest", "to": "blocks", "label": "2 h blocks" },
    { "from": "blocks", "to": "compactor", "label": "rollups" },
    { "from": "ingest", "to": "qf", "label": "recent data" },
    { "from": "blocks", "to": "qf", "label": "history" },
    { "from": "qf", "to": "cache" },
    { "from": "qf", "to": "dash" },
    { "from": "ingest", "to": "rules", "label": "recent data" },
    { "from": "rules", "to": "am" },
    { "from": "am", "to": "notif" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Ingestion throughput.** Ten million active series in memory plus 667,000 samples per second is more than we want on one TSDB node, and a single node would also be a single point of failure. [Shard](#sharding) series across **ingesters** by `hash(series_id)` using [consistent hashing](supp:consistent-hashing), and write each series to 2–3 ingesters so losing one loses nothing. An **ingest stream** between collectors and ingesters absorbs bursts and ingester restarts ([message queues](#message-queues), [back pressure](#back-pressure)); collectors keep only a small local buffer.

**Memory and cardinality.** Ingesters hold the head block for every active series. Per-tenant and per-metric series limits, label allow-lists, and a "top series by cardinality" report keep growth under control. Deploys create churn (new `instance` labels), so plan for more series per day than are active at any moment.

**Long-term storage.** Ingesters upload completed 2-hour blocks to an [object store](supp:blob-and-object-storage) and keep only recent data locally. A compactor merges blocks, removes replica duplicates, and writes downsampled blocks. Object storage makes the 8.4 TB per year of rollups (and much more raw data, if desired) cheap and durable; query nodes cache block indexes and hot chunks.

**Query load during incidents.** A **query frontend** splits long range queries by day, runs the pieces in parallel, caches results for completed time intervals (data in the past does not change), and queues queries so one huge query cannot starve the rest. Step-align queries so the cache hits. Long ranges automatically use rollups.

**Alerting must survive partial failures.** Run two evaluator replicas per rule shard; both send to the **Alert Manager cluster**, whose members share notification state and deduplicate. Alerts must not depend on the long-term path: evaluators query recent data from ingesters directly. Keep the alerting path in each region independent so a regional outage is still reported by the surviving regions.

**Multiple regions.** Collect and store metrics in the region where they are produced (cross-region bandwidth is expensive, and local monitoring must work when the link is down) and offer a **global query view** that fans out to regions. Cross-region rules run on aggregated series only ([multi-region](supp:multi-region-and-disaster-recovery)).

**Late and out-of-order samples.** Pushed samples can arrive late. Accept writes within a bounded window behind the head and reject older ones, or route them to a separate path, so immutable blocks stay immutable.

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How would you support multiple tenants?** Add a tenant id to every series and request, enforce per-tenant ingestion and query limits ([rate limiting](supp:rate-limiting)), and shard so one noisy tenant cannot exhaust a shared ingester.
* **What if a target is scraped twice by two collectors during a rebalance?** The series gets a few extra samples at slightly different timestamps, which `rate()` and graphs tolerate; exact duplicates (same series and timestamp, for example from replicated ingesters) are dropped at query time or by the compactor.
* **How do you get p99 latency across 1,000 instances?** Sum the histogram bucket counters across instances, then compute the quantile; never average per-instance p99s.
* **How fast can an alert fire?** Scrape interval + evaluation interval + `for` duration + group wait: 15 s + 30 s + 5 min + 30 s ≈ 6 minutes for the rule above; shorten `for` for severe conditions.
* **Why not store metrics in a relational database?** Hundreds of thousands of tiny inserts per second, one row per sample, with indexes on every label is orders of magnitude less space-efficient than compressed chunks and postings lists.
* **How would you detect that a service stopped reporting entirely?** Alert on `up == 0` for scraped targets, and on `absent()` of an expected metric for pushed ones.

### Common mistakes

* Putting high-cardinality values (user ids, request ids, URLs with ids) into labels.
* Averaging percentiles across instances.
* Paging on every cause instead of on user-facing symptoms, leading to alert fatigue.
* Letting the alerting path depend on the same components as dashboards and long-term storage.
* Forgetting downsampling and retention, so year-long queries scan raw data.
* No meta-monitoring: nobody notices that monitoring itself is down.

## Source(s) and further reading

* [Gorilla: a fast, scalable, in-memory time series database (VLDB 2015)](https://www.vldb.org/pvldb/vol8/p1816-teller.pdf)
* [Prometheus documentation: overview](https://prometheus.io/docs/introduction/overview/) and [storage](https://prometheus.io/docs/prometheus/latest/storage/)
* [Prometheus alerting rules](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/) and [Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/)
* [Monitoring distributed systems (Google SRE book)](https://sre.google/sre-book/monitoring-distributed-systems/)
* [Observability: metrics, logs, traces and SLOs](supp:observability)
