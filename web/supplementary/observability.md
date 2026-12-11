# Observability: Metrics, Logs, Traces and SLOs

The primer's solutions end with "continue benchmarking and monitoring your system to address bottlenecks as they come up", and its [availability in numbers](#availability-in-numbers) lesson shows how little downtime 99.9% allows. Dapper, Google's tracing system, is listed in its [real world architectures](#real-world-architectures). This lesson explains how you actually know whether a system is healthy: metrics, logs, traces, and service level objectives.

## The three signals

| Signal | What it is | Good for | Cost |
|---|---|---|---|
| **Metrics** | Numbers aggregated over time (requests/s, error rate, latency histogram, queue depth) | Dashboards, alerting, trends, capacity planning | Cheap per data point; expensive with high cardinality |
| **Logs** | Discrete, timestamped records of events | Debugging specific requests and errors | Storage and indexing grow with traffic |
| **Traces** | The path of one request across services, as a tree of timed *spans* | Finding which hop is slow in a distributed call | Instrumentation; usually sampled |

### Metrics

* **Counter**: only goes up (requests served). Graph its rate.
* **Gauge**: goes up and down (memory in use, queue length).
* **Histogram**: distribution of values (request latency) counted into buckets, so percentiles can be estimated (to bucket precision) and **aggregated across servers**.

Look at **percentiles**, not averages. If 98 requests take 10 ms and two take 5 s, the average is (98 × 10 + 2 × 5,000) / 100 ≈ 110 ms — a number no user actually experienced — while p50 is 10 ms and p99 is 5 s, which shows the tail directly. Report p50, p95 and p99 (and p99.9 for high-traffic services). Percentiles cannot be averaged across machines; aggregate the underlying histograms instead.

Beware **cardinality**: a label such as `user_id` turns one metric into millions of time series. Keep labels to bounded sets (endpoint, status code, region).

Three useful checklists:

* **Four golden signals** (Google SRE): latency, traffic, errors, saturation.
* **RED** for request-driven services: Rate, Errors, Duration.
* **USE** for resources (CPU, disks, queues): Utilization, Saturation, Errors.

### Logs

* Write **structured** logs (JSON key/value pairs) so they can be filtered and aggregated:

```json
{"ts": "2026-12-11T10:15:02.418Z", "level": "error", "service": "write-api",
 "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736", "route": "POST /pastes",
 "status": 500, "duration_ms": 1240, "error": "timeout calling sql-primary"}
```

* Include a **request/trace id** in every line so you can follow one request.
* Use levels consistently, sample noisy debug logs, never log secrets or personal data, and set retention periods.

### Distributed tracing

A trace is a tree of **spans**, each recording a service, an operation, start time and duration, linked by a shared **trace id** and parent span ids:

```text
GET /timeline  ─────────────────────────────────────────── 180 ms
 ├─ auth-service.verify ───── 12 ms
 ├─ timeline-service.read ─────────────────────── 150 ms
 │   ├─ redis.get timeline:123 ── 3 ms
 │   └─ user-service.batch_get ───────────────── 140 ms   ◄── the slow hop
 └─ render ── 8 ms
```

The trace context travels between services in request headers (the W3C **`traceparent`** header) and in message metadata for [event-driven flows](supp:event-driven-architecture). **OpenTelemetry** is the vendor-neutral standard for producing metrics, logs and traces; Jaeger and Zipkin are common open-source trace backends.

## SLIs, SLOs and SLAs

* **SLI** (indicator): a measured quantity, e.g. "fraction of `GET /pastes/:id` requests that succeed in under 200 ms".
* **SLO** (objective): a target for the SLI over a window, e.g. "99.9% over 30 days".
* **SLA** (agreement): a contractual promise with consequences, usually looser than the internal SLO.

The **error budget** is `1 − SLO`. With a 99.9% monthly SLO the budget is 0.1% — about 43 minutes of full outage per 30 days (43m 49.7s for the average-length month used in the primer's availability table), or the equivalent number of failed requests. While budget remains, teams ship features; when it is exhausted, they prioritize reliability. Use the [availability calculator](/toolkit/availability) to convert other targets.

## Alerting

* **Alert on symptoms users feel** (high error rate, high latency, SLO burn), not on every cause (one CPU at 90%).
* Every page must be **actionable** and urgent; everything else becomes a ticket or a dashboard.
* **Burn-rate alerts** fire when the error budget is being consumed too fast — e.g. at a rate that would exhaust a month's budget in a few days.
* Complement internal metrics with **synthetic checks** that exercise the system from outside, like a user would.

## Using it in an interview

When asked "how would you operate this?", name: RED metrics per service with latency percentiles, structured logs with trace ids, sampled distributed tracing, an SLO for the most important user journey, and symptom-based alerting. It also answers "how would you find the bottleneck?" — the primer's step 4 asks you to **benchmark, profile, address bottlenecks, repeat**.

## Source(s) and further reading

* [Dapper, a Large-Scale Distributed Systems Tracing Infrastructure](http://static.googleusercontent.com/media/research.google.com/en//pubs/archive/36356.pdf) — linked from the primer
* [Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/) and [Service Level Objectives](https://sre.google/sre-book/service-level-objectives/) (Google SRE book)
* [OpenTelemetry documentation](https://opentelemetry.io/docs/)
* [W3C Trace Context](https://www.w3.org/TR/trace-context/)
* [The USE Method (Brendan Gregg)](https://www.brendangregg.com/usemethod.html)
